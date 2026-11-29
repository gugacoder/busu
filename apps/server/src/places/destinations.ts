/** `GET /api/destinations`: os bairros do caminho, sem baldeação, a partir de pontos de embarque. */

import { distanceMeters } from "../journeys/geo.ts";
import type { IndexedStop, StopIndex } from "../journeys/stop-index.ts";
import type { PlaceCatalog } from "./catalog.ts";
import type {
  DestinationBoardingDto,
  DestinationDto,
  DestinationLineDto,
  DestinationStreetDto,
  LineRefDto,
} from "./contract.ts";
import { compareLines, lineKeyOf } from "./near.ts";

interface Group {
  id: string;
  kind: "neighborhood" | "street";
  name: string;
  stops: Map<number, IndexedStop>;
  order: number;
  boardings: Map<number, Map<string, DestinationLineDto>>;
  streets: Map<string, StreetAcc>;
}

interface StreetAcc {
  stops: Map<number, IndexedStop>;
  lines: Map<string, LineRefDto>;
  /** menor posição (pontos depois do embarque) em que a rua aparece */
  firstAt: number;
}

export type DestinationOrder = "lines" | "path";

/** Rua de nome curto demais: a chave ganhou o bairro junto ("rua a (centro)"). */
const isShortStreet = (key: string) => key.endsWith(")");

export function destinationsFrom(
  index: StopIndex,
  catalog: PlaceCatalog,
  originStopIds: number[],
  order: DestinationOrder = "lines",
): DestinationDto[] {
  const groups = new Map<string, Group>();
  const neighborhoods = catalog.neighborhoods();
  const streets = catalog.streets();

  for (const originId of originStopIds) {
    const origin = index.getStop(originId);
    if (!origin) continue;
    const originNeighborhood = catalog.stopPlace(originId)?.neighborhoodKey ?? null;

    for (const { tripId, sequence } of index.tripsAt(originId)) {
      const trip = index.getTrip(tripId);
      if (!trip) continue;
      const line = catalog.lineOf(trip);
      const lineKey = lineKeyOf(line);
      /** bairro -> posição (base 1) em que aparece no caminho desta viagem */
      const seenInTrip = new Map<string, number>();

      for (const s of trip.stops) {
        if (s.sequence <= sequence) continue;
        const place = catalog.stopPlace(s.id);
        const stop = index.getStop(s.id);
        if (!place || !stop) continue;
        let id: string;
        let kind: Group["kind"];
        let name: string;
        if (place.neighborhoodKey) {
          if (place.neighborhoodKey === originNeighborhood) continue; // não é "para onde"
          id = place.neighborhoodKey;
          kind = "neighborhood";
          name = neighborhoods.get(id)?.name ?? stop.name;
        } else if (place.streetKey) {
          id = `street:${place.streetKey}`;
          kind = "street";
          name = streets.get(place.streetKey)?.name ?? stop.name;
        } else {
          continue;
        }
        if (!seenInTrip.has(id)) seenInTrip.set(id, seenInTrip.size + 1);
        const thisOrder = seenInTrip.get(id)!;
        let group = groups.get(id);
        if (!group) {
          group = { id, kind, name, stops: new Map(), order: thisOrder, boardings: new Map(), streets: new Map() };
          groups.set(id, group);
        }
        group.stops.set(stop.id, stop);
        group.order = Math.min(group.order, thisOrder);
        if (kind === "neighborhood" && place.streetKey && !isShortStreet(place.streetKey)) {
          let st = group.streets.get(place.streetKey);
          if (!st) {
            st = { stops: new Map(), lines: new Map(), firstAt: Infinity };
            group.streets.set(place.streetKey, st);
          }
          st.stops.set(stop.id, stop);
          st.lines.set(lineKey, { number: line.number, name: line.name });
          st.firstAt = Math.min(st.firstAt, s.sequence - sequence);
        }
        let boarding = group.boardings.get(originId);
        if (!boarding) group.boardings.set(originId, (boarding = new Map()));
        const entry = boarding.get(lineKey);
        // a ordem da linha é a do bairro no caminho desta viagem (a primeira vez que aparece)
        if (!entry) boarding.set(lineKey, { ...line, order: thisOrder });
        else entry.order = Math.min(entry.order, thisOrder);
      }
    }
  }

  const result: DestinationDto[] = [];
  for (const group of groups.values()) {
    const stops = [...group.stops.values()];
    const center = {
      lat: stops.reduce((n, s) => n + s.lat, 0) / stops.length,
      lng: stops.reduce((n, s) => n + s.lng, 0) / stops.length,
    };
    const rep = stops.reduce((best, s) =>
      distanceMeters(center, s) < distanceMeters(center, best) ? s : best,
    );
    const union = new Map<string, LineRefDto>();
    const boardings: DestinationBoardingDto[] = [];
    for (const [stopId, lineMap] of group.boardings) {
      const lines = [...lineMap.values()].sort((a, b) => a.order - b.order || compareLines(a, b));
      for (const l of lines) union.set(lineKeyOf(l), { number: l.number, name: l.name });
      boardings.push({ stopId, stopName: index.getStop(stopId)?.name ?? "", lines });
    }
    boardings.sort((a, b) => b.lines.length - a.lines.length || a.stopId - b.stopId);
    const streetList: { dto: DestinationStreetDto; firstAt: number }[] = [];
    for (const [key, st] of group.streets) {
      const pts = [...st.stops.values()];
      const c = {
        lat: pts.reduce((n, p) => n + p.lat, 0) / pts.length,
        lng: pts.reduce((n, p) => n + p.lng, 0) / pts.length,
      };
      const r = pts.reduce((b, p) => (distanceMeters(c, p) < distanceMeters(c, b) ? p : b));
      streetList.push({
        firstAt: st.firstAt,
        dto: {
          name: streets.get(key)?.name ?? r.name,
          lat: r.lat,
          lng: r.lng,
          stopCount: pts.length,
          lines: [...st.lines.values()].sort(compareLines),
        },
      });
    }
    streetList.sort(
      (a, b) =>
        b.dto.lines.length - a.dto.lines.length ||
        a.firstAt - b.firstAt ||
        a.dto.name.localeCompare(b.dto.name, "pt-BR"),
    );
    result.push({
      id: group.id,
      kind: group.kind,
      name: group.name,
      lat: rep.lat,
      lng: rep.lng,
      stopCount: stops.length,
      order: group.order,
      lines: [...union.values()].sort(compareLines),
      boardings,
      streets: streetList.map((x) => x.dto),
    });
  }
  if (order === "path") {
    return result.sort(
      (a, b) =>
        Number(a.kind === "street") - Number(b.kind === "street") ||
        a.order - b.order ||
        b.lines.length - a.lines.length ||
        a.name.localeCompare(b.name, "pt-BR"),
    );
  }
  return result.sort(
    (a, b) =>
      b.lines.length - a.lines.length || a.order - b.order || a.name.localeCompare(b.name, "pt-BR"),
  );
}
