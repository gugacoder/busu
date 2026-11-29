/** Rotas de lugares: leitura e validação do pedido (mensagens em português) e a resposta. */

import type { Hono } from "hono";
import { DEFAULT_FROM_RADIUS_M } from "../journeys/compute.ts";
import type { LatLng } from "../journeys/geo.ts";
import { MAX_FROM_STOPS, MAX_RADIUS_M, parseLatLng } from "../journeys/route.ts";
import type { DestinationOrder } from "./destinations.ts";
import type { PlacesErrorResponse } from "./contract.ts";
import { DEFAULT_NEAR_RADIUS_M, MAX_NEAR_RADIUS_M } from "./near.ts";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, MIN_QUERY_LENGTH } from "./search.ts";
import type { PlaceService } from "./service.ts";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function numberParam(
  text: string | undefined,
  name: string,
  fallback: number,
  max: number,
  integer = false,
): Result<number> {
  if (text === undefined || text === "") return { ok: true, value: fallback };
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > max || (integer && !Number.isInteger(value))) {
    return {
      ok: false,
      error: integer
        ? `"${name}" deve ser um número inteiro de 1 a ${max}.`
        : `"${name}" deve ser um número de metros maior que 0 e até ${max}.`,
    };
  }
  return { ok: true, value };
}

export function parseNearQuery(
  params: Record<string, string | undefined>,
): Result<{ at: LatLng; radiusM: number }> {
  if (!params["at"]) return { ok: false, error: 'Falta a posição: "at=latitude,longitude".' };
  const at = parseLatLng(params["at"], "at");
  if (typeof at === "string") return { ok: false, error: at };
  const radius = numberParam(params["radius"], "radius", DEFAULT_NEAR_RADIUS_M, MAX_NEAR_RADIUS_M);
  if (!radius.ok) return radius;
  return { ok: true, value: { at, radiusM: radius.value } };
}

export function parseDestinationsQuery(
  params: Record<string, string | undefined>,
): Result<{ stopIds: number[]; from: LatLng | null; fromRadiusM: number; order: DestinationOrder }> {
  let stopIds: number[] = [];
  const rawStops = params["fromStops"];
  if (rawStops !== undefined && rawStops !== "") {
    const items = rawStops.split(",").map((s) => s.trim());
    if (items.some((s) => !/^\d{1,12}$/.test(s))) {
      return { ok: false, error: '"fromStops" deve ser uma lista de números de ponto separados por vírgula.' };
    }
    if (items.length > MAX_FROM_STOPS) {
      return { ok: false, error: `"fromStops" aceita no máximo ${MAX_FROM_STOPS} pontos.` };
    }
    stopIds = items.map(Number);
  }
  let from: LatLng | null = null;
  if (params["from"]) {
    const parsed = parseLatLng(params["from"], "from");
    if (typeof parsed === "string") return { ok: false, error: parsed };
    from = parsed;
  }
  if (!from && stopIds.length === 0) {
    return { ok: false, error: 'Falta a origem: "fromStops=<pontos>" ou "from=latitude,longitude".' };
  }
  const radius = numberParam(params["fromRadius"], "fromRadius", DEFAULT_FROM_RADIUS_M, MAX_RADIUS_M);
  if (!radius.ok) return radius;
  const order = params["order"] ?? "lines";
  if (order !== "lines" && order !== "path") {
    return { ok: false, error: '"order" deve ser "lines" (mais linhas primeiro) ou "path" (ordem do caminho).' };
  }
  return { ok: true, value: { stopIds, from, fromRadiusM: radius.value, order } };
}

export function parseSearchQuery(
  params: Record<string, string | undefined>,
): Result<{ q: string; limit: number }> {
  const q = (params["q"] ?? "").trim();
  if ([...q].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length < MIN_QUERY_LENGTH) {
    return { ok: false, error: `Digite pelo menos ${MIN_QUERY_LENGTH} letras para buscar: "q=<texto>".` };
  }
  const limit = numberParam(params["limit"], "limit", DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, true);
  if (!limit.ok) return limit;
  return { ok: true, value: { q, limit: limit.value } };
}

export function registerPlaceRoutes(app: Hono, service: PlaceService | undefined): void {
  const unavailable: PlacesErrorResponse = { error: "A consulta de lugares não está disponível." };

  app.get("/api/stops/near", (c) => {
    const parsed = parseNearQuery(c.req.query());
    if (!parsed.ok) return c.json<PlacesErrorResponse>({ error: parsed.error }, 400);
    if (!service) return c.json<PlacesErrorResponse>(unavailable, 503);
    return c.json(service.near(parsed.value.at, parsed.value.radiusM));
  });

  app.get("/api/destinations", (c) => {
    const parsed = parseDestinationsQuery(c.req.query());
    if (!parsed.ok) return c.json<PlacesErrorResponse>({ error: parsed.error }, 400);
    if (!service) return c.json<PlacesErrorResponse>(unavailable, 503);
    return c.json(service.destinations(parsed.value));
  });

  app.get("/api/places/search", (c) => {
    const parsed = parseSearchQuery(c.req.query());
    if (!parsed.ok) return c.json<PlacesErrorResponse>({ error: parsed.error }, 400);
    if (!service) return c.json<PlacesErrorResponse>(unavailable, 503);
    return c.json(service.search(parsed.value.q, parsed.value.limit));
  });
}
