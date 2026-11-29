/** Dados reais para os testes de "de X para Y": as 180 viagens e as partidas gravadas. */

import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LiveDepartures } from "../src/journeys/compute.ts";
import { createStopIndex, type StopIndex } from "../src/journeys/stop-index.ts";
import type { StopDepartures, Trip } from "../src/source/mobilibus/contract.ts";
import { mapDepartures, mapTripDetails } from "../src/source/mobilibus/mappers.ts";
import { readFixture } from "./helpers.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/mobilibus/", import.meta.url));

export const TRIP_DETAILS_FILES: string[] = readdirSync(FIXTURES).filter((f) =>
  f.startsWith("trip-details-"),
);

const tripIdOf = (file: string) => Number(/(\d+)\.json$/.exec(file)?.[1]);

export const ALL_TRIPS: Trip[] = TRIP_DETAILS_FILES.map((f) =>
  mapTripDetails(readFixture(f), tripIdOf(f)),
);

/** Índice novo com as 180 viagens das fixtures. */
export function fixtureIndex(): StopIndex {
  return createStopIndex(ALL_TRIPS);
}

/** Mapa `endpoint:id` -> arquivo, com todas as `trip-details` (para `createFixtureFetch`). */
export function tripDetailsFileMap(): Record<string, string> {
  return Object.fromEntries(TRIP_DETAILS_FILES.map((f) => [`trip-details:${tripIdOf(f)}`, f]));
}

export function departuresFixture(file: string): StopDepartures {
  return mapDepartures(readFixture(file));
}

/** Partidas como se tivessem acabado de vir da base, na hora em que ela respondeu. */
export function liveFrom(data: StopDepartures): LiveDepartures {
  return { data, fetchedAt: Date.parse(data.serverTime), stale: false };
}

// Pontos e destinos medidos em docs/04-brainstorm/dados-de-x-a-y.md
export const FILGUEIRAS_STOP = 28325262;
export const CENTRO = { lat: -21.75901604, lng: -43.34794617 };
export const RIO_BRANCO_RIGHT_SIDE = 28324825;
export const RIO_BRANCO_WRONG_SIDE = 28324578;
export const RODOVIARIA = { lat: -21.73820496, lng: -43.37425613 };

export const DEP_FILGUEIRAS_2124 = "departures-28325262-2124.json";
export const DEP_RIGHT_SIDE_2131 = "departures-28324825-2131.json";
export const DEP_WRONG_SIDE_2124 = "departures-28324578-2124.json";
