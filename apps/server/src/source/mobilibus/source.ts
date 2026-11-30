import type { Cached, CachedLoader, LoadContext } from "../../cache/cached-loader.ts";
import type { MobilibusRawApi } from "./api.ts";
import { DEFAULT_LONG_TTL_MS, DEFAULT_SHORT_TTL_MS } from "./config.ts";
import type { Route, RouteTimetable, StopDepartures, Trip } from "./contract.ts";
import { mapDepartures, mapRoutes, mapTimetable, mapTripDetails } from "./mappers.ts";

export const DEPARTURES_KEY_PREFIX = "departures-";

/**
 * O que pode virar arquivo: tudo, menos as partidas de um ponto que o índice não conhece (um ID
 * inventado num pedido, por exemplo). `knowsStop` é consultado a cada gravação, porque o índice cresce.
 */
export function createDurableRule(knowsStop: (stopId: number) => boolean): (key: string) => boolean {
  return (key) => !key.startsWith(DEPARTURES_KEY_PREFIX) || knowsStop(Number(key.slice(DEPARTURES_KEY_PREFIX.length)));
}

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
  routes(context?: LoadContext): Promise<Cached<Route[]>>;
  /** `data` é `null` quando a base não conhece o id (use o `id` de `routes`, não o número). */
  timetable(routeId: number, context?: LoadContext): Promise<Cached<RouteTimetable | null>>;
  tripDetails(tripId: number, context?: LoadContext): Promise<Cached<Trip>>;
  departures(stopId: number, context?: LoadContext): Promise<Cached<StopDepartures>>;
}

export function createMobilibusSource(options: MobilibusSourceOptions): MobilibusSource {
  const { api, cache } = options;
  const longTtl = options.longTtlMs ?? DEFAULT_LONG_TTL_MS;
  const shortTtl = options.shortTtlMs ?? DEFAULT_SHORT_TTL_MS;

  return {
    routes: (context) => cache.load("routes", longTtl, async (signal) => mapRoutes(await api.routes(signal)), context),
    timetable: (routeId, context) =>
      cache.load(
        `timetable-${routeId}`,
        longTtl,
        async (signal) => mapTimetable(await api.timetable(routeId, signal)),
        context,
      ),
    tripDetails: (tripId, context) =>
      cache.load(
        `trip-details-${tripId}`,
        longTtl,
        async (signal) => mapTripDetails(await api.tripDetails(tripId, signal), tripId),
        context,
      ),
    departures: (stopId, context) =>
      cache.load(
        `${DEPARTURES_KEY_PREFIX}${stopId}`,
        shortTtl,
        async (signal) => mapDepartures(await api.departures(stopId, signal)),
        context,
      ),
  };
}
