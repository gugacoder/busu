/**
 * Índice de pontos montado a partir das listas de pontos das viagens conhecidas.
 *
 * A base não busca pontos por coordenada; o índice só conhece os pontos das
 * viagens que já foram baixadas (`trip-details`). Um mesmo `stopId` em várias
 * viagens é um ponto só. Ele cresce a cada viagem nova e pode ser reconstruído
 * do cache ao subir o servidor (`loadStopIndexFromCache`).
 */

import type { CacheStore } from "../cache/cache-store.ts";
import type { Trip } from "../source/mobilibus/contract.ts";
import { distanceMeters, type LatLng } from "./geo.ts";

export interface IndexedStop {
  id: number;
  name: string;
  lat: number;
  lng: number;
}

export interface StopNearby {
  stop: IndexedStop;
  distanceM: number;
}

export interface TripAtStop {
  tripId: number;
  /** Posição (base 1) do ponto na lista da viagem. Um laço daria mais de uma. */
  sequence: number;
}

export interface StopIndex {
  /** Acrescenta (ou substitui) uma viagem. */
  addTrip(trip: Trip): void;
  hasTrip(tripId: number): boolean;
  getTrip(tripId: number): Trip | undefined;
  getStop(stopId: number): IndexedStop | undefined;
  /** Pontos a até `radiusM` metros, do mais perto ao mais longe. */
  stopsNear(point: LatLng, radiusM: number): StopNearby[];
  /** Viagens conhecidas que passam no ponto, com a posição. */
  tripsAt(stopId: number): TripAtStop[];
  /** Todos os pontos conhecidos (para agrupar por bairro e rua). */
  allStops(): IterableIterator<IndexedStop>;
  /** Todas as viagens conhecidas. */
  allTrips(): IterableIterator<Trip>;
  readonly tripCount: number;
  readonly stopCount: number;
}

export function createStopIndex(trips: Iterable<Trip> = []): StopIndex {
  const tripsById = new Map<number, Trip>();
  const stops = new Map<number, IndexedStop>();
  /** stopId -> (tripId -> posições) */
  const passing = new Map<number, Map<number, number[]>>();

  function removeTrip(trip: Trip): void {
    for (const s of trip.stops) passing.get(s.id)?.delete(trip.id);
  }

  const index: StopIndex = {
    addTrip(trip) {
      const previous = tripsById.get(trip.id);
      if (previous) removeTrip(previous);
      tripsById.set(trip.id, trip);
      for (const s of trip.stops) {
        if (!stops.has(s.id)) stops.set(s.id, { id: s.id, name: s.name, lat: s.lat, lng: s.lng });
        let byTrip = passing.get(s.id);
        if (!byTrip) passing.set(s.id, (byTrip = new Map()));
        const positions = byTrip.get(trip.id) ?? [];
        positions.push(s.sequence);
        byTrip.set(trip.id, positions);
      }
    },
    hasTrip: (tripId) => tripsById.has(tripId),
    getTrip: (tripId) => tripsById.get(tripId),
    getStop: (stopId) => stops.get(stopId),
    allStops: () => stops.values(),
    allTrips: () => tripsById.values(),
    stopsNear(point, radiusM) {
      const found: StopNearby[] = [];
      for (const stop of stops.values()) {
        const distanceM = distanceMeters(point, stop);
        if (distanceM <= radiusM) found.push({ stop, distanceM });
      }
      return found.sort((a, b) => a.distanceM - b.distanceM || a.stop.id - b.stop.id);
    },
    tripsAt(stopId) {
      const result: TripAtStop[] = [];
      for (const [tripId, positions] of passing.get(stopId) ?? []) {
        for (const sequence of positions) result.push({ tripId, sequence });
      }
      return result;
    },
    get tripCount() {
      return tripsById.size;
    },
    get stopCount() {
      return stops.size;
    },
  };

  for (const trip of trips) index.addTrip(trip);
  return index;
}

export const TRIP_DETAILS_KEY_PREFIX = "trip-details-";

/**
 * Reconstrói o índice com as viagens guardadas no cache (inclusive as vencidas:
 * a lista de pontos quase nunca muda). Exige um armazenamento que liste chaves.
 */
export async function loadStopIndexFromCache(store: CacheStore): Promise<StopIndex> {
  const index = createStopIndex();
  if (!store.keys) return index;
  for (const key of await store.keys(TRIP_DETAILS_KEY_PREFIX)) {
    try {
      const entry = await store.get(key);
      const trip = entry?.value as Trip | undefined;
      if (trip && typeof trip.id === "number" && Array.isArray(trip.stops)) index.addTrip(trip);
    } catch {
      // entrada ilegível: ignora, a viagem será buscada de novo quando aparecer
    }
  }
  return index;
}
