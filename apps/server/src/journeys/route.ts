/** `GET /api/journeys`: leitura e validação do pedido (mensagens em português) e a resposta. */

import type { Hono } from "hono";
import { DEFAULT_FROM_RADIUS_M, DEFAULT_TO_RADIUS_M, type JourneyQuery } from "./compute.ts";
import type { JourneyErrorResponse } from "./contract.ts";
import { isSourceBusy } from "../source/busy.ts";
import type { LatLng } from "./geo.ts";
import type { JourneyService } from "./service.ts";

export const MAX_RADIUS_M = 2000;
export const MAX_FROM_STOPS = 30;

type Parsed = { ok: true; query: JourneyQuery } | { ok: false; error: string };

export function parseLatLng(text: string, name: string): LatLng | string {
  const parts = text.split(",").map((p) => p.trim());
  const [latText, lngText] = parts;
  if (parts.length !== 2 || !latText || !lngText) {
    return `"${name}" deve ser "latitude,longitude", por exemplo ${name}=-21.759,-43.348.`;
  }
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return `"${name}" tem latitude ou longitude que não é número.`;
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return `"${name}" está fora do mapa: a latitude vai de -90 a 90 e a longitude de -180 a 180.`;
  }
  return { lat, lng };
}

function parseRadius(text: string | undefined, name: string, fallback: number): number | string {
  if (text === undefined || text === "") return fallback;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_RADIUS_M) {
    return `"${name}" deve ser um número de metros maior que 0 e até ${MAX_RADIUS_M}.`;
  }
  return value;
}

/** Lê os parâmetros do pedido. Exportado para teste. */
export function parseJourneyQuery(params: Record<string, string | undefined>): Parsed {
  const { from, to, fromStops, fromRadius, toRadius } = params;

  if (!to) return { ok: false, error: 'Falta o destino: "to=latitude,longitude".' };
  const toPoint = parseLatLng(to, "to");
  if (typeof toPoint === "string") return { ok: false, error: toPoint };

  let fromPoint: LatLng | null = null;
  if (from) {
    const parsed = parseLatLng(from, "from");
    if (typeof parsed === "string") return { ok: false, error: parsed };
    fromPoint = parsed;
  }

  let stops: number[] | null = null;
  if (fromStops !== undefined && fromStops !== "") {
    const items = fromStops.split(",").map((s) => s.trim());
    if (items.some((s) => !/^\d{1,12}$/.test(s))) {
      return { ok: false, error: '"fromStops" deve ser uma lista de números de ponto separados por vírgula.' };
    }
    if (items.length > MAX_FROM_STOPS) {
      return { ok: false, error: `"fromStops" aceita no máximo ${MAX_FROM_STOPS} pontos.` };
    }
    stops = items.map(Number);
  }

  if (!fromPoint && !stops) {
    return { ok: false, error: 'Falta a origem: "from=latitude,longitude" ou "fromStops=<pontos>".' };
  }

  const fromRadiusM = parseRadius(fromRadius, "fromRadius", DEFAULT_FROM_RADIUS_M);
  if (typeof fromRadiusM === "string") return { ok: false, error: fromRadiusM };
  const toRadiusM = parseRadius(toRadius, "toRadius", DEFAULT_TO_RADIUS_M);
  if (typeof toRadiusM === "string") return { ok: false, error: toRadiusM };

  return {
    ok: true,
    query: { from: fromPoint, fromStops: stops, to: toPoint, fromRadiusM, toRadiusM },
  };
}

export function registerJourneyRoute(app: Hono, service: JourneyService | undefined): void {
  app.get("/api/journeys", async (c) => {
    const parsed = parseJourneyQuery(c.req.query());
    if (!parsed.ok) return c.json<JourneyErrorResponse>({ error: parsed.error }, 400);
    if (!service) {
      return c.json<JourneyErrorResponse>({ error: "O cálculo de trajetos não está disponível." }, 503);
    }
    try {
      return c.json(await service.plan(parsed.query, c.get("accountEmail") as string | undefined));
    } catch (error) {
      if (isSourceBusy(error)) {
        c.header("Retry-After", "10");
        return c.json<JourneyErrorResponse>({ error: "Os horários estão ocupados agora. Tente de novo em instantes." }, 503);
      }
      return c.json<JourneyErrorResponse>(
        { error: "Não foi possível calcular o trajeto agora. Tente de novo em instantes." },
        502,
      );
    }
  });
}
