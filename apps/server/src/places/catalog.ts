/**
 * Visão de "lugares" sobre o índice de pontos: bairro e rua de cada ponto (pela regra
 * de `parseStopName`), grupos por bairro e por rua, pontas de linha e a linha de cada
 * viagem. Recalculada sozinha quando o índice cresce (o serviço de trajetos acrescenta
 * viagens a cada pedido).
 */

import { distanceMeters, type LatLng } from "../journeys/geo.ts";
import type { IndexedStop, StopIndex } from "../journeys/stop-index.ts";
import type { Trip } from "../source/mobilibus/contract.ts";
import type { LineRefDto } from "./contract.ts";
import { normalizeStreet, normalizeText, parseStopName, pickDisplayForm, streetGroupKey } from "./neighborhood.ts";
import type { TripLines } from "./trip-lines.ts";

export interface StopPlace {
  stopId: number;
  /** Chave do bairro (sem acento nem caixa), ou `null`. */
  neighborhoodKey: string | null;
  /** Chave do logradouro, ou `null`. */
  streetKey: string | null;
}

export interface PlaceGroup {
  key: string;
  /** Grafia a mostrar (a mais frequente, com acento). */
  name: string;
  stopIds: number[];
  /** Ponto do grupo mais perto do centro dele. */
  representative: IndexedStop;
}

export interface StreetGroup extends PlaceGroup {
  /** Bairro mais frequente na rua. */
  topNeighborhoodKey: string | null;
}

export interface LineEnd {
  line: LineRefDto;
  /** Textos em que a busca procura (normalizados): número, nome da linha, nomes das viagens. */
  fields: { text: string; display: string }[];
  /** Ponto terminal da viagem. */
  stop: IndexedStop;
}

export interface PlaceCatalog {
  stopPlace(stopId: number): StopPlace | undefined;
  neighborhoods(): Map<string, PlaceGroup>;
  streets(): Map<string, StreetGroup>;
  lineEnds(): LineEnd[];
  /** Linha da viagem (ou o nome da viagem, sem número, quando a linha não é conhecida). */
  lineOf(trip: Trip): LineRefDto;
  /** Rótulo de um ponto como destino: bairro, senão rua, senão nome do ponto. */
  labelOf(stop: IndexedStop): string;
}

function representativeOf(stops: IndexedStop[]): IndexedStop {
  const center: LatLng = {
    lat: stops.reduce((n, s) => n + s.lat, 0) / stops.length,
    lng: stops.reduce((n, s) => n + s.lng, 0) / stops.length,
  };
  let best = stops[0]!;
  let bestDistance = Infinity;
  for (const s of stops) {
    const d = distanceMeters(center, s);
    if (d < bestDistance || (d === bestDistance && s.id < best.id)) {
      best = s;
      bestDistance = d;
    }
  }
  return best;
}

interface Analysis {
  places: Map<number, StopPlace>;
  neighborhoods: Map<string, PlaceGroup>;
  streets: Map<string, StreetGroup>;
  lineEnds: LineEnd[];
}

export function createPlaceCatalog(index: StopIndex, lines: TripLines): PlaceCatalog {
  let cached: { version: string; analysis: Analysis } | undefined;

  function lineOf(trip: Trip): LineRefDto {
    const line = lines.get(trip.id);
    return line ? { number: line.number, name: line.name } : { number: null, name: trip.name };
  }

  function analyze(): Analysis {
    const places = new Map<number, StopPlace>();
    const nbForms = new Map<string, Map<string, number>>();
    const nbStops = new Map<string, IndexedStop[]>();
    const stForms = new Map<string, Map<string, number>>();
    const stStops = new Map<string, IndexedStop[]>();
    const stNeighborhoods = new Map<string, Map<string, number>>();

    const count = (m: Map<string, Map<string, number>>, key: string, form: string) => {
      let forms = m.get(key);
      if (!forms) m.set(key, (forms = new Map()));
      forms.set(form, (forms.get(form) ?? 0) + 1);
    };
    const push = (m: Map<string, IndexedStop[]>, key: string, stop: IndexedStop) => {
      let list = m.get(key);
      if (!list) m.set(key, (list = []));
      list.push(stop);
    };

    for (const stop of index.allStops()) {
      const parsed = parseStopName(stop.name);
      const neighborhoodKey = parsed.neighborhood ? normalizeText(parsed.neighborhood) : null;
      const streetKey = parsed.street ? streetGroupKey(parsed.street, neighborhoodKey) : null;
      places.set(stop.id, {
        stopId: stop.id,
        neighborhoodKey: neighborhoodKey || null,
        streetKey: streetKey || null,
      });
      if (neighborhoodKey && parsed.neighborhood) {
        count(nbForms, neighborhoodKey, parsed.neighborhood);
        push(nbStops, neighborhoodKey, stop);
      }
      if (streetKey && parsed.street) {
        count(stForms, streetKey, parsed.street);
        push(stStops, streetKey, stop);
        if (neighborhoodKey) {
          let counts = stNeighborhoods.get(streetKey);
          if (!counts) stNeighborhoods.set(streetKey, (counts = new Map()));
          counts.set(neighborhoodKey, (counts.get(neighborhoodKey) ?? 0) + 1);
        }
      }
    }

    const neighborhoods = new Map<string, PlaceGroup>();
    for (const [key, stops] of nbStops) {
      neighborhoods.set(key, {
        key,
        name: pickDisplayForm(nbForms.get(key)!, () => true),
        stopIds: stops.map((s) => s.id),
        representative: representativeOf(stops),
      });
    }
    const streets = new Map<string, StreetGroup>();
    for (const [key, stops] of stStops) {
      let top: string | null = null;
      let topCount = 0;
      for (const [nb, n] of stNeighborhoods.get(key) ?? []) {
        if (n > topCount || (n === topCount && top !== null && nb < top)) {
          top = nb;
          topCount = n;
        }
      }
      streets.set(key, {
        key,
        name: pickDisplayForm(stForms.get(key)!, (form) => normalizeText(form) === normalizeStreet(form)),
        stopIds: stops.map((s) => s.id),
        representative: representativeOf(stops),
        topNeighborhoodKey: top,
      });
    }

    // Pontas de linha: uma por (linha, ponto terminal); junta os nomes das variantes.
    const ends = new Map<string, LineEnd>();
    for (const trip of index.allTrips()) {
      const last = trip.stops.at(-1);
      if (!last) continue;
      const line = lineOf(trip);
      const lineKey = line.number ?? `viagem:${normalizeText(line.name)}`;
      const key = `${lineKey}|${last.id}`;
      let end = ends.get(key);
      if (!end) {
        const stop = index.getStop(last.id) ?? { id: last.id, name: last.name, lat: last.lat, lng: last.lng };
        end = { line, fields: [], stop };
        ends.set(key, end);
      }
      const add = (display: string) => {
        const text = normalizeText(display);
        if (text && !end.fields.some((f) => f.text === text)) end.fields.push({ text, display });
      };
      add(line.name);
      add(trip.name);
      if (line.number) {
        const text = normalizeText(line.number);
        if (!end.fields.some((f) => f.text === text)) end.fields.push({ text, display: line.name });
      }
    }

    return { places, neighborhoods, streets, lineEnds: [...ends.values()] };
  }

  function current(): Analysis {
    const version = `${index.tripCount}:${index.stopCount}:${lines.tripCount}`;
    if (!cached || cached.version !== version) cached = { version, analysis: analyze() };
    return cached.analysis;
  }

  return {
    stopPlace: (stopId) => current().places.get(stopId),
    neighborhoods: () => current().neighborhoods,
    streets: () => current().streets,
    lineEnds: () => current().lineEnds,
    lineOf,
    labelOf(stop) {
      const a = current();
      const place = a.places.get(stop.id);
      if (place?.neighborhoodKey) return a.neighborhoods.get(place.neighborhoodKey)?.name ?? stop.name;
      if (place?.streetKey) return a.streets.get(place.streetKey)?.name ?? stop.name;
      return stop.name;
    },
  };
}
