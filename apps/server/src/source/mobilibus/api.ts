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
  routes(): Promise<RawRoute[]>;
  /** `routeId` é o id interno (de `routes`), não o número da linha. */
  timetable(routeId: number): Promise<RawTimetableRoute[]>;
  tripDetails(tripId: number): Promise<RawTripDetails>;
  departures(stopId: number): Promise<RawDeparturesResponse>;
}

export function createMobilibusRawApi(http: MobilibusHttp): MobilibusRawApi {
  return {
    routes: () => http.get("routes") as Promise<RawRoute[]>,
    timetable: (routeId) =>
      http.get("timetable", { route_id: routeId }) as Promise<RawTimetableRoute[]>,
    tripDetails: (tripId) =>
      http.get("trip-details", { trip_id: tripId }) as Promise<RawTripDetails>,
    departures: (stopId) =>
      http.get("departures", { stop_id: stopId }) as Promise<RawDeparturesResponse>,
  };
}
