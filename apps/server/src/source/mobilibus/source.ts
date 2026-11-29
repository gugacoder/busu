import type { Cached, CachedLoader } from "../../cache/cached-loader.ts";
import type { MobilibusRawApi } from "./api.ts";
import { DEFAULT_LONG_TTL_MS, DEFAULT_SHORT_TTL_MS } from "./config.ts";
import type { Route, RouteTimetable, StopDepartures, Trip } from "./contract.ts";
import { mapDepartures, mapRoutes, mapTimetable, mapTripDetails } from "./mappers.ts";

export interface MobilibusSourceOptions {
  api: MobilibusRawApi;
  cache: CachedLoader;
  /** Cache longo: routes, timetable, trip-details. Padrão 24 h. */
  longTtlMs?: number;
  /** Cache curto: departures. Padrão 20 s. */
  shortTtlMs?: number;
}

/**
 * A fonte de dados no nosso contrato. É a única peça que o resto do app precisa
 * conhecer da Mobilibus: cache, fila e conversão ficam por trás.
 */
export interface MobilibusSource {
  routes(): Promise<Cached<Route[]>>;
  /** `data` é `null` quando a base não conhece o id (use o `id` de `routes`, não o número). */
  timetable(routeId: number): Promise<Cached<RouteTimetable | null>>;
  tripDetails(tripId: number): Promise<Cached<Trip>>;
  departures(stopId: number): Promise<Cached<StopDepartures>>;
}

export function createMobilibusSource(options: MobilibusSourceOptions): MobilibusSource {
  const { api, cache } = options;
  const longTtl = options.longTtlMs ?? DEFAULT_LONG_TTL_MS;
  const shortTtl = options.shortTtlMs ?? DEFAULT_SHORT_TTL_MS;

  return {
    routes: () => cache.load("routes", longTtl, async () => mapRoutes(await api.routes())),
    timetable: (routeId) =>
      cache.load(`timetable-${routeId}`, longTtl, async () =>
        mapTimetable(await api.timetable(routeId)),
      ),
    tripDetails: (tripId) =>
      cache.load(`trip-details-${tripId}`, longTtl, async () =>
        mapTripDetails(await api.tripDetails(tripId), tripId),
      ),
    departures: (stopId) =>
      cache.load(`departures-${stopId}`, shortTtl, async () =>
        mapDepartures(await api.departures(stopId)),
      ),
  };
}
