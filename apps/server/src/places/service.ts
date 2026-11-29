/** Junta o índice de pontos e o mapa viagem-linha nas três consultas de lugares. */

import type { LatLng } from "../journeys/geo.ts";
import type { StopIndex } from "../journeys/stop-index.ts";
import { createPlaceCatalog, type PlaceCatalog } from "./catalog.ts";
import type { DestinationsResponse, PlacesSearchResponse, StopsNearResponse } from "./contract.ts";
import { destinationsFrom, type DestinationOrder } from "./destinations.ts";
import { nearbyStops } from "./near.ts";
import { searchPlaces } from "./search.ts";
import type { TripLines } from "./trip-lines.ts";

export interface PlaceService {
  near(at: LatLng, radiusM: number): StopsNearResponse;
  destinations(origin: { stopIds: number[]; from: LatLng | null; fromRadiusM: number; order?: DestinationOrder }): DestinationsResponse;
  search(query: string, limit: number): PlacesSearchResponse;
  readonly catalog: PlaceCatalog;
}

export function createPlaceService(options: { index: StopIndex; lines: TripLines }): PlaceService {
  const { index, lines } = options;
  const catalog = createPlaceCatalog(index, lines);
  return {
    catalog,
    near: (at, radiusM) => ({ at, radiusM, stops: nearbyStops(index, catalog, at, radiusM) }),
    destinations({ stopIds, from, fromRadiusM, order }) {
      const ids = new Set(stopIds.filter((id) => index.getStop(id)));
      if (from) for (const { stop } of index.stopsNear(from, fromRadiusM)) ids.add(stop.id);
      const origin = [...ids];
      return { origin: { stopIds: origin }, destinations: destinationsFrom(index, catalog, origin, order) };
    },
    search: (query, limit) => ({ query, results: searchPlaces(catalog, query, limit) }),
  };
}
