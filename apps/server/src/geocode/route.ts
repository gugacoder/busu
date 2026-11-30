/** Rota de endereços: leitura e validação do pedido (mensagens em português) e a resposta. */

import type { Hono } from "hono";
import { isSourceBusy } from "../source/busy.ts";
import { isPhotonError } from "../source/photon/errors.ts";
import type { Geocoder } from "../source/photon/source.ts";
import type { GeocodeErrorResponse, GeocodeResponse } from "./contract.ts";

export const MIN_GEOCODE_QUERY = 3;
export const MAX_GEOCODE_QUERY = 80;
export const DEFAULT_GEOCODE_LIMIT = 8;
export const MAX_GEOCODE_LIMIT = 10;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseGeocodeQuery(params: Record<string, string | undefined>): Result<{ q: string; limit: number }> {
  const q = (params["q"] ?? "").replace(/\s+/g, " ").trim();
  if ([...q].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length < MIN_GEOCODE_QUERY) {
    return { ok: false, error: `Digite pelo menos ${MIN_GEOCODE_QUERY} letras para buscar: "q=<texto>".` };
  }
  if (q.length > MAX_GEOCODE_QUERY) {
    return { ok: false, error: `"q" aceita no máximo ${MAX_GEOCODE_QUERY} caracteres.` };
  }
  const raw = params["limit"];
  if (raw === undefined || raw === "") return { ok: true, value: { q, limit: DEFAULT_GEOCODE_LIMIT } };
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_GEOCODE_LIMIT) {
    return { ok: false, error: `"limit" deve ser um número inteiro de 1 a ${MAX_GEOCODE_LIMIT}.` };
  }
  return { ok: true, value: { q, limit } };
}

export function registerGeocodeRoute(app: Hono, geocoder: Geocoder | undefined): void {
  app.get("/api/geocode", async (c) => {
    const parsed = parseGeocodeQuery(c.req.query());
    if (!parsed.ok) return c.json<GeocodeErrorResponse>({ error: parsed.error }, 400);
    if (!geocoder) return c.json<GeocodeErrorResponse>({ error: "A busca de endereços não está disponível." }, 503);
    try {
      const places = await geocoder.search(parsed.value.q, c.get("accountEmail") as string | undefined);
      return c.json<GeocodeResponse>({ query: parsed.value.q, results: places.slice(0, parsed.value.limit) });
    } catch (error) {
      if (isSourceBusy(error)) {
        c.header("Retry-After", "5");
        return c.json<GeocodeErrorResponse>({ error: "A busca de endereços está ocupada. Tente de novo em instantes." }, 503);
      }
      if (isPhotonError(error) && error.kind === "timeout") {
        return c.json<GeocodeErrorResponse>({ error: "O serviço de endereços demorou demais para responder." }, 504);
      }
      // o que deu errado fica no registro do servidor; para a tela basta saber que foi o serviço de fora
      console.warn("geocode:", error instanceof Error ? error.message : error);
      return c.json<GeocodeErrorResponse>({ error: "O serviço de endereços não respondeu." }, 502);
    }
  });
}
