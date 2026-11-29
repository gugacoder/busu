/** `GET /api/stops/near`: pontos perto de uma coordenada, com o que passa neles e para onde. */

import type { LatLng } from "../journeys/geo.ts";
import type { StopIndex } from "../journeys/stop-index.ts";
import type { PlaceCatalog } from "./catalog.ts";
import type { LineAtStopDto, LineHeadingDto, LineRefDto, StopNearDto, TowardsDto } from "./contract.ts";

export const DEFAULT_NEAR_RADIUS_M = 150;
/** 1000 m: o maior raio em que a origem de um trajeto procura pontos (o mapa de apontar desenha esse círculo). */
export const MAX_NEAR_RADIUS_M = 1000;

/** Número da linha em ordem natural ("9" antes de "100"); sem número vai para o fim. */
export function compareLines(a: LineRefDto, b: LineRefDto): number {
  if (a.number && b.number) {
    return a.number.localeCompare(b.number, "pt-BR", { numeric: true }) || a.name.localeCompare(b.name, "pt-BR");
  }
  if (a.number) return -1;
  if (b.number) return 1;
  return a.name.localeCompare(b.name, "pt-BR");
}

export const lineKeyOf = (line: LineRefDto): string => line.number ?? `viagem:${line.name}`;

export function nearbyStops(
  index: StopIndex,
  catalog: PlaceCatalog,
  point: LatLng,
  radiusM: number,
): StopNearDto[] {
  return index.stopsNear(point, radiusM).map(({ stop, distanceM }) => {
    const ownHood = catalog.stopPlace(stop.id)?.neighborhoodKey ?? null;
    const toward = new Map<string, { name: string; lines: Set<string>; order: number }>();
    const byLine = new Map<string, { line: LineRefDto; headings: Map<string, LineHeadingDto> }>();
    for (const { tripId, sequence } of index.tripsAt(stop.id)) {
      const trip = index.getTrip(tripId);
      if (!trip) continue;
      const last = trip.stops.at(-1);
      const stopsToEnd = trip.stops.length - sequence;
      if (!last || stopsToEnd < 1) continue; // a viagem termina aqui: ninguém embarca para lugar nenhum
      const line = catalog.lineOf(trip);
      const key = lineKeyOf(line);
      const seen = new Set<string>();
      for (const s of trip.stops) {
        if (s.sequence <= sequence) continue;
        const hood = catalog.stopPlace(s.id)?.neighborhoodKey;
        if (!hood || hood === ownHood || seen.has(hood)) continue;
        seen.add(hood);
        let t = toward.get(hood);
        if (!t) {
          t = { name: catalog.neighborhoods().get(hood)?.name ?? s.name, lines: new Set(), order: seen.size };
          toward.set(hood, t);
        }
        t.lines.add(key);
        t.order = Math.min(t.order, seen.size);
      }
      let entry = byLine.get(key);
      if (!entry) byLine.set(key, (entry = { line, headings: new Map() }));
      const destination = catalog.labelOf(index.getStop(last.id) ?? { id: last.id, name: last.name, lat: last.lat, lng: last.lng });
      const known = entry.headings.get(destination);
      if (!known || stopsToEnd < known.stopsToEnd) entry.headings.set(destination, { destination, stopsToEnd });
    }
    const lines: LineAtStopDto[] = [...byLine.values()]
      .sort((a, b) => compareLines(a.line, b.line))
      .map(({ line, headings }) => ({
        ...line,
        headings: [...headings.values()].sort(
          (a, b) => a.stopsToEnd - b.stopsToEnd || a.destination.localeCompare(b.destination, "pt-BR"),
        ),
      }));
    const hasNeighborhood = Boolean(catalog.stopPlace(stop.id)?.neighborhoodKey);
    const towards: TowardsDto[] = [...toward.values()]
      .sort((a, b) => b.lines.size - a.lines.size || a.order - b.order || a.name.localeCompare(b.name, "pt-BR"))
      .slice(0, 3)
      .map((t) => ({ name: t.name, lineCount: t.lines.size }));
    return {
      id: stop.id,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      distanceM: Math.round(distanceM),
      neighborhood: hasNeighborhood ? catalog.labelOf(stop) : null,
      towards,
      lines,
    };
  });
}
