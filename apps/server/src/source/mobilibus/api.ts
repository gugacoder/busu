import type { MobilibusHttp } from "./http-client.ts";
import type {
  RawDeparturesResponse,
  RawRoute,
  RawTimetableRoute,
  RawTripDetails,
} from "./raw-types.ts";

/**
 * Os endpoints que o app usa, ainda no formato CRU. Só o adaptador usa isto;
 * o resto do app passa por `createMobilibusSource`.
 */
export interface MobilibusRawApi {
  routes(signal?: AbortSignal): Promise<RawRoute[]>;
  /** `routeId` é o id interno (de `routes`), não o número da linha. */
  timetable(routeId: number, signal?: AbortSignal): Promise<RawTimetableRoute[]>;
  tripDetails(tripId: number, signal?: AbortSignal): Promise<RawTripDetails>;
  departures(stopId: number, signal?: AbortSignal): Promise<RawDeparturesResponse>;
}

export function createMobilibusRawApi(http: MobilibusHttp): MobilibusRawApi {
  return {
    routes: (signal) => http.get("routes", {}, signal) as Promise<RawRoute[]>,
    timetable: (routeId, signal) =>
      http.get("timetable", { route_id: routeId }, signal) as Promise<RawTimetableRoute[]>,
    tripDetails: (tripId, signal) =>
      http.get("trip-details", { trip_id: tripId }, signal) as Promise<RawTripDetails>,
    departures: (stopId, signal) =>
      http.get("departures", { stop_id: stopId }, signal) as Promise<RawDeparturesResponse>,
  };
}
