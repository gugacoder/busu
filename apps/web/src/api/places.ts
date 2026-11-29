/*
  Cliente das três rotas de apoio de lugares (pontos perto, bairros do caminho, busca de lugar).
  Nenhuma delas fala com a base da cidade: quem responde é o índice do servidor do app.
*/
import { useEffect, useState } from "preact/hooks";
import { reportUnauthorized } from "../auth/session.ts";
import type { DestinationsResponse, PlacesSearchResponse, StopsNearResponse } from "./places-types.ts";

export type RemoteFailureReason = "network" | "timeout" | "server" | "request";

export type RemoteResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: RemoteFailureReason; status?: number; message?: string };

export const PLACES_TIMEOUT_MS = 10_000;

/** Respostas já vistas nesta sessão: voltar um passo não busca de novo. */
const cache = new Map<string, unknown>();
export function clearPlacesCache(): void {
  cache.clear();
}

export async function getJson<T>(url: string, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<RemoteResult<T>> {
  if (cache.has(url)) return { ok: true, data: cache.get(url) as T };
  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? PLACES_TIMEOUT_MS);
  try {
    const res = await doFetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (res.status === 401) reportUnauthorized(); // sessão vencida: a casca leva à tela de entrada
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
      const failure: RemoteResult<T> = { ok: false, reason: res.status === 400 ? "request" : "server", status: res.status };
      if (message !== undefined) failure.message = message;
      return failure;
    }
    if (typeof body !== "object" || body === null) return { ok: false, reason: "server", status: res.status };
    cache.set(url, body);
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, reason: timedOut ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

const coord = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;

export const stopsNearUrl = (at: { lat: number; lng: number }, radiusM: number) =>
  `/api/stops/near?at=${coord(at)}&radius=${radiusM}`;
/** Sempre na ordem do caminho do ônibus (as ruas sem bairro vêm no fim). */
export const destinationsUrl = (stopIds: readonly number[]) => `/api/destinations?fromStops=${stopIds.join(",")}&order=path`;
export const placesSearchUrl = (q: string) => `/api/places/search?q=${encodeURIComponent(q)}`;

export type StopsNear = StopsNearResponse;
export type Destinations = DestinationsResponse;
export type PlacesSearch = PlacesSearchResponse;

export interface Remote<T> {
  loading: boolean;
  data: T | null;
  failure: Extract<RemoteResult<T>, { ok: false }> | null;
  retry: () => void;
}

/** Busca uma URL (null = não busca nada) e acompanha o estado. Trocar a URL descarta a resposta antiga. */
export function useRemote<T>(url: string | null): Remote<T> {
  const [state, setState] = useState<{ url: string | null; data: T | null; failure: Remote<T>["failure"]; loading: boolean }>({
    url: null,
    data: null,
    failure: null,
    loading: false,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (url === null) {
      setState({ url: null, data: null, failure: null, loading: false });
      return;
    }
    let alive = true;
    setState({ url, data: null, failure: null, loading: true });
    void getJson<T>(url).then((r) => {
      if (!alive) return;
      setState(r.ok ? { url, data: r.data, failure: null, loading: false } : { url, data: null, failure: r, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [url, attempt]);

  // enquanto a URL nova ainda não entrou no estado, já é "carregando" (nunca mostra a resposta da URL velha)
  const current = state.url === url;
  return {
    loading: url !== null && (!current || state.loading),
    data: current ? state.data : null,
    failure: current ? state.failure : null,
    retry: () => setAttempt((n) => n + 1),
  };
}
