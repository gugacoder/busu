/**
 * Conversão do formato CRU da Mobilibus para o contrato do app.
 *
 * Armadilhas tratadas aqui (ver docs/04-brainstorm/dados-por-historia.md):
 * - `routeId` não é o número da linha; o número é `shortName`;
 * - partida real = tem `vehicleId`;
 * - `stopSequence` e `seq` são base 1 (mantido);
 * - horários com `nextDay`, e na `timetable` com hora acima de 24;
 * - o "Z" de `positionTime` em `trip-details` não é UTC;
 * - o `shape` (traçado) é descartado.
 */

import type {
  RealVehicle,
  Route,
  RouteTimetable,
  Stop,
  StopDeparture,
  StopDepartures,
  Trip,
  TripDepartures,
  VehiclePosition,
} from "./contract.ts";
import { MobilibusError } from "./errors.ts";
import type {
  RawDeparture,
  RawDeparturesResponse,
  RawRoute,
  RawTimetableRoute,
  RawTripDetails,
} from "./raw-types.ts";
import { DEFAULT_UTC_OFFSET_HOURS, localStampToInstant, parseClockSeconds } from "./time.ts";

const SECONDS_PER_DAY = 86_400;
const DEFAULT_COLOR = "#007CBA";
const DEFAULT_TEXT_COLOR = "#FFFFFF";

function invalid(endpoint: string, message: string): MobilibusError {
  return new MobilibusError("invalid-response", endpoint, message);
}

function requireArray<T>(value: unknown, endpoint: string, what: string): T[] {
  if (!Array.isArray(value)) throw invalid(endpoint, `${what} não é uma lista`);
  return value as T[];
}

function requireObject<T extends object>(value: unknown, endpoint: string): T {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(endpoint, "resposta não é um objeto");
  }
  return value as T;
}

// ---------------------------------------------------------------- routes

export function mapRoutes(raw: unknown): Route[] {
  return requireArray<RawRoute>(raw, "routes", "resposta").map((r) => ({
    id: r.routeId,
    number: r.shortName,
    name: r.longName,
    color: r.color ?? DEFAULT_COLOR,
    textColor: r.textColor ?? DEFAULT_TEXT_COLOR,
  }));
}

// ------------------------------------------------------------- timetable

/** `null` quando a base não conhece o `route_id` (devolve lista vazia). */
export function mapTimetable(raw: unknown): RouteTimetable | null {
  const list = requireArray<RawTimetableRoute>(raw, "timetable", "resposta");
  const route = list[0];
  if (!route) return null;
  return {
    routeId: route.routeId,
    routeNumber: route.shortName,
    routeName: route.longName,
    directions: route.timetable.directions.map((d) => ({
      directionId: d.directionId,
      label: d.desc,
      services: d.services.map((s) => ({
        id: s.serviceId,
        name: s.desc,
        days: s.days,
        departures: s.departures.map((dep) => ({
          // Pode passar de 24h ("24:25"): fica acima de 86400, de propósito.
          departureSeconds: parseClockSeconds(dep.dep, "timetable"),
          arrivalSeconds: parseClockSeconds(dep.arr, "timetable"),
          variant: dep.seq,
        })),
      })),
    })),
    trips: route.timetable.trips.map((t) => ({
      id: t.tripId,
      name: t.tripDesc,
      directionId: t.directionId,
      variant: t.seq,
    })),
  };
}

// ----------------------------------------------------------- trip-details

/** `tripId` não vem na resposta; quem chamou passa. */
export function mapTripDetails(raw: unknown, tripId: number): Trip {
  const endpoint = "trip-details";
  const t = requireObject<RawTripDetails>(raw, endpoint);
  const stops = requireArray<RawTripDetails["stops"][number]>(t.stops, endpoint, "stops");
  const utcOffset = t.tzOffset ?? DEFAULT_UTC_OFFSET_HOURS;
  return {
    id: tripId,
    name: t.tripName,
    routeName: t.routeName,
    stops: stops.map(
      (s, index): Stop => ({
        id: s.stopId,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        sequence: index + 1,
        secondsFromStart: s.int,
        waitSeconds: s.wait,
      }),
    ),
    services: (t.services ?? []).map((s) => ({
      name: s.name,
      days: s.days,
      departureSeconds: s.departures.map((d) => parseClockSeconds(d, endpoint)),
    })),
    vehicles: (t.vehicles ?? []).map(
      (v): VehiclePosition => ({
        vehicleId: v.vehicleId,
        positionAt: localStampToInstant(v.positionTime, utcOffset, endpoint),
        lat: v.lat,
        lng: v.lng,
        percentTravelled: v.percTravelled,
        heading: v.heading,
        scheduledStartSeconds: parseClockSeconds(v.startTime, endpoint),
        delaySeconds: v.delay,
        nextStopSequence: v.seq,
      }),
    ),
  };
}

// ------------------------------------------------------------- departures

function mapDeparture(raw: RawDeparture, serverTimeMs: number): StopDeparture {
  const total = parseClockSeconds(raw.time, "departures");
  // Depois da meia-noite pode vir "00:37:49" com nextDay, ou "24:37:49": aceita as duas.
  const secondsOfDay = total % SECONDS_PER_DAY;
  const nextDay = raw.nextDay || total >= SECONDS_PER_DAY;

  const isReal = typeof raw.vehicleId === "string" && raw.vehicleId !== "";
  let vehicle: RealVehicle | null = null;
  if (isReal) {
    const age = raw.positionAge ?? 0;
    vehicle = {
      vehicleId: raw.vehicleId as string,
      gpsAt: new Date(serverTimeMs - age * 1000).toISOString(),
      positionAgeSeconds: age,
      bearing: raw.bearing ?? 0,
      nextStopSequence: raw.stopSequence ?? 0,
      delaySeconds: raw.delay ?? 0,
    };
  }
  return {
    feedId: raw.tripFeedId,
    kind: isReal ? "real" : "table",
    secondsOfDay,
    nextDay,
    vehicle,
  };
}

export function mapDepartures(raw: unknown): StopDepartures {
  const endpoint = "departures";
  const r = requireObject<RawDeparturesResponse>(raw, endpoint);
  const trips = requireArray<RawDeparturesResponse["trips"][number]>(r.trips, endpoint, "trips");
  if (typeof r.time !== "number") throw invalid(endpoint, "falta o campo time");
  return {
    stopName: r.stopName,
    serverTime: new Date(r.time).toISOString(),
    trips: trips.map(
      (t): TripDepartures => ({
        tripId: t.tripId,
        headsign: t.headsign,
        directionId: t.directionId,
        routeId: t.routeId,
        routeNumber: t.shortName,
        routeName: t.longName,
        color: t.color ?? DEFAULT_COLOR,
        stopSequence: t.stopSequence,
        departures: t.departures.map((d) => mapDeparture(d, r.time)),
      }),
    ),
  };
}
