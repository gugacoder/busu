/*
  Cliente de GET /api/journeys ("de X para Y, sem baldeação").
  - chamada com tempo limite;
  - o último resultado de cada trajeto fica guardado no aparelho, para o modo sem rede.
*/
import { reportStatus } from "../auth/session.ts";
import type { JourneyResponse, LatLngDto } from "./journeys-types.ts";

export interface JourneyRequest {
  from?: LatLngDto;
  /** Pontos de embarque já escolhidos (trajeto guardado). */
  fromStops?: number[];
  to: LatLngDto;
  /** Raio de busca de pontos em volta de `from` (o servidor usa 400 se não vier). */
  fromRadiusM?: number;
  toRadiusM?: number;
}

/**
 * Por que falhou:
 * - "network": o pedido nem chegou (sem rede, servidor do app fora do ar);
 * - "timeout": o servidor do app demorou demais;
 * - "server": o servidor do app respondeu com erro ou com algo que não é o contrato;
 * - "busy": o servidor está ocupado, ou a conta pediu demais (429, 503), com a mensagem dele;
 * - "request": o servidor recusou o pedido (400), com a mensagem dele.
 * A falha da BASE DA CIDADE não chega aqui: nesse caso o servidor responde 200 com dado de
 * reserva e avisa em `freshness.anyStale` e `completeness.failedStops`.
 */
export type JourneyFailureReason = "network" | "timeout" | "server" | "busy" | "request";

export interface JourneyFailure {
  ok: false;
  reason: JourneyFailureReason;
  status?: number;
  message?: string;
  /** Ocupado: em quantos segundos o servidor pede para tentar de novo. */
  retryAfterS?: number;
}

export type JourneyResult = { ok: true; data: JourneyResponse } | JourneyFailure;

/** A primeira busca num lugar movimentado demora: o servidor está aprendendo as linhas dali. */
export const JOURNEY_TIMEOUT_MS = 20_000;

const coord = (p: LatLngDto) => `${p.lat},${p.lng}`;

export function journeyUrl(req: JourneyRequest): string {
  const q = new URLSearchParams();
  if (req.from) q.set("from", coord(req.from));
  if (req.fromStops && req.fromStops.length > 0) q.set("fromStops", req.fromStops.join(","));
  q.set("to", coord(req.to));
  if (req.fromRadiusM !== undefined) q.set("fromRadius", String(req.fromRadiusM));
  if (req.toRadiusM !== undefined) q.set("toRadius", String(req.toRadiusM));
  // vírgulas legíveis: o servidor aceita das duas formas, e a URL fica igual à do contrato
  return "/api/journeys?" + q.toString().replace(/%2C/g, ",");
}

function looksLikeJourneyResponse(v: unknown): v is JourneyResponse {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r["generatedAt"] === "string" &&
    Array.isArray(r["options"]) &&
    typeof r["freshness"] === "object" &&
    r["freshness"] !== null &&
    typeof r["completeness"] === "object" &&
    r["completeness"] !== null &&
    typeof r["boarding"] === "object" &&
    r["boarding"] !== null
  );
}

export async function fetchJourney(
  req: JourneyRequest,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<JourneyResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? JOURNEY_TIMEOUT_MS);

  try {
    const res = await doFetch(journeyUrl(req), { signal: controller.signal, headers: { accept: "application/json" } });
    reportStatus(res.status); // sessão vencida ou acesso retirado: a casca troca de tela
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const message =
        typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string"
          ? (body as { error: string }).error
          : undefined;
      const failure: JourneyFailure = { ok: false, reason: res.status === 400 ? "request" : res.status === 429 || res.status === 503 ? "busy" : "server", status: res.status };
      if (message !== undefined) failure.message = message;
      const retryAfterS = Number(res.headers.get("retry-after") ?? Number.NaN);
      if (failure.reason === "busy" && Number.isFinite(retryAfterS) && retryAfterS > 0) failure.retryAfterS = retryAfterS;
      return failure;
    }
    if (!looksLikeJourneyResponse(body)) return { ok: false, reason: "server", status: res.status };
    return { ok: true, data: body };
  } catch {
    return { ok: false, reason: timedOut ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- o último resultado de cada trajeto, guardado no aparelho ---------- */

export interface StoredJourneyResult {
  data: JourneyResponse;
  /** Quando o aparelho recebeu (relógio do aparelho, ms). */
  savedAt: number;
}

const LAST_PREFIX = "busu:ultimo:";

export function saveLastResult(journeyId: string, data: JourneyResponse, savedAt: number): void {
  try {
    localStorage.setItem(LAST_PREFIX + journeyId, JSON.stringify({ savedAt, data }));
  } catch {
    // sem armazenamento: o modo sem rede fica sem o último dado
  }
}

export function readLastResult(journeyId: string): StoredJourneyResult | null {
  try {
    const raw = localStorage.getItem(LAST_PREFIX + journeyId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; data?: unknown };
    if (typeof parsed.savedAt !== "number" || !looksLikeJourneyResponse(parsed.data)) return null;
    return { data: parsed.data, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}
