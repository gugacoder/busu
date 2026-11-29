/**
 * De que linha é cada viagem. O `trip-details` não diz; quem liga `tripId` a linha são
 * as tabelas (`timetable-<routeId>`) guardadas em cache, e o nome bonito da linha
 * vem de `routes`. Montado ao subir, junto do índice de pontos.
 */

import type { CacheStore } from "../cache/cache-store.ts";
import type { Route, RouteTimetable } from "../source/mobilibus/contract.ts";

export interface TripLine {
  /** Número da linha (`shortName`). */
  number: string;
  /** Nome da linha (de `routes` quando conhecido). */
  name: string;
  /** Nome da viagem, como na tabela. */
  tripName: string;
  directionId: number;
}

export interface TripLines {
  get(tripId: number): TripLine | undefined;
  /** Liga as viagens de uma tabela à linha dela. */
  addTimetable(timetable: RouteTimetable, routeName?: string): void;
  readonly tripCount: number;
}

export function createTripLines(
  timetables: Iterable<RouteTimetable> = [],
  routes: Iterable<Route> = [],
): TripLines {
  const byTrip = new Map<number, TripLine>();
  const routeNames = new Map<number, string>();
  for (const r of routes) routeNames.set(r.id, r.name);

  const lines: TripLines = {
    get: (tripId) => byTrip.get(tripId),
    addTimetable(timetable, routeName) {
      const name = routeName ?? routeNames.get(timetable.routeId) ?? timetable.routeName;
      for (const trip of timetable.trips) {
        byTrip.set(trip.id, {
          number: timetable.routeNumber,
          name,
          tripName: trip.name,
          directionId: trip.directionId,
        });
      }
    },
    get tripCount() {
      return byTrip.size;
    },
  };
  for (const t of timetables) lines.addTimetable(t);
  return lines;
}

export const TIMETABLE_KEY_PREFIX = "timetable-";

/** Reconstrói o mapa das tabelas e de `routes` guardadas no cache (inclusive as vencidas). */
export async function loadTripLinesFromCache(store: CacheStore): Promise<TripLines> {
  let routes: Route[] = [];
  try {
    const entry = await store.get("routes");
    if (Array.isArray(entry?.value)) routes = entry.value as Route[];
  } catch {
    // sem lista de linhas: usa o nome da tabela
  }
  const lines = createTripLines([], routes);
  if (!store.keys) return lines;
  for (const key of await store.keys(TIMETABLE_KEY_PREFIX)) {
    try {
      const timetable = (await store.get(key))?.value as RouteTimetable | null | undefined;
      if (timetable && typeof timetable.routeId === "number" && Array.isArray(timetable.trips)) {
        lines.addTimetable(timetable);
      }
    } catch {
      // entrada ilegível: a viagem fica sem linha
    }
  }
  return lines;
}
