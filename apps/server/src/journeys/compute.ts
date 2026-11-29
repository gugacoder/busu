/**
 * O cálculo "de X para Y, sem baldeação", como função pura sobre dados já carregados.
 * Quem busca o que falta é o orquestrador (`service.ts`).
 *
 * Regras (docs/04-brainstorm/dados-de-x-a-y.md e dados-por-historia.md, itens 3 a 5):
 * - lugar é grupo de pontos: todos os pontos do índice no raio da origem (ou os dados);
 * - só contam as viagens que as partidas ao vivo de cada ponto trazem;
 * - a viagem serve se há ponto a até `toRadiusM` do destino DEPOIS do embarque
 *   (antes = sentido errado); a descida é o mais perto do destino entre os de depois;
 * - a mesma viagem a partir de vários pontos: fica o mais perto da origem; empate, o primeiro na viagem;
 * - avalia por viagem (variante) e agrupa por linha + sentido + ponto de embarque;
 * - partida real = tem veículo: pontos até o embarque = posição do embarque − próximo ponto do carro.
 */

import type { StopDepartures, Trip, TripDepartures } from "../source/mobilibus/contract.ts";
import { DEFAULT_UTC_OFFSET_HOURS } from "../source/mobilibus/time.ts";
import type {
  AlightStopDto,
  BoardingStopDto,
  CandidateStopDto,
  JourneyDepartureDto,
  JourneyOptionDto,
  JourneyResponse,
  JourneyVariantDto,
} from "./contract.ts";
import { distanceMeters, type LatLng } from "./geo.ts";
import type { StopIndex } from "./stop-index.ts";

export const DEFAULT_FROM_RADIUS_M = 400;
export const DEFAULT_TO_RADIUS_M = 400;
/**
 * Até aqui, todo ponto em volta da origem é consultado (é assim que o app aprende as linhas de um
 * lugar e sabe dizer "por este ponto passam N linhas e nenhuma vai para lá"). Mais longe que isto,
 * só os pontos de onde alguma viagem JÁ CONHECIDA chega ao destino (`usefulCandidates`).
 */
export const ALWAYS_CONSULT_RADIUS_M = 400;

const DAY_MS = 86_400_000;
const OFFSET_MS = DEFAULT_UTC_OFFSET_HOURS * 3_600_000;

export interface JourneyQuery {
  from: LatLng | null;
  fromStops: number[] | null;
  to: LatLng;
  fromRadiusM: number;
  toRadiusM: number;
}

/** Partidas ao vivo de um ponto, como vieram do cache. */
export interface LiveDepartures {
  data: StopDepartures;
  /** Instante (ms) em que foram lidas da base. */
  fetchedAt: number;
  stale: boolean;
}

export interface ComputeInput {
  query: JourneyQuery;
  index: StopIndex;
  /** Partidas por `stopId`. Ponto candidato sem entrada aqui conta como falha. */
  live: ReadonlyMap<number, LiveDepartures>;
  /** Instante "agora" (ms). */
  now: number;
  /** Candidatos já escolhidos (o orquestrador fixa a lista que consultou); senão, resolve da consulta. */
  candidateStopIds?: readonly number[];
}

export interface Candidate {
  stopId: number;
  distanceM: number | null;
}

/** Os pontos de embarque candidatos: os `fromStops` dados, ou os do índice no raio da origem. */
export function resolveCandidates(query: JourneyQuery, index: StopIndex): Candidate[] {
  if (query.fromStops) {
    return [...new Set(query.fromStops)].map((stopId) => ({
      stopId,
      distanceM: distanceFrom(query.from, index, stopId),
    }));
  }
  if (!query.from) return [];
  return index
    .stopsNear(query.from, query.fromRadiusM)
    .map((n) => ({ stopId: n.stop.id, distanceM: n.distanceM }));
}

/** As viagens conhecidas que passam no ponto e, depois dele, chegam a até `toRadiusM` do destino. */
function servingTripsAt(index: StopIndex, stopId: number, to: LatLng, toRadiusM: number): number[] {
  const serving = new Set<number>();
  for (const { tripId, sequence } of index.tripsAt(stopId)) {
    if (serving.has(tripId)) continue;
    const trip = index.getTrip(tripId);
    if (!trip) continue;
    const boardIndex = boardingIndex(trip, stopId, sequence);
    if (boardIndex >= 0 && bestAlight(trip, boardIndex, to, toRadiusM)) serving.add(tripId);
  }
  return [...serving];
}

/**
 * Dos candidatos de um raio grande, os que vale a pena consultar ao vivo (cada consulta é uma
 * chamada à base, uma por vez: 77 pontos a 1000 m do Centro seriam minutos).
 * Ficam: todos os pontos a até `ALWAYS_CONSULT_RADIUS_M`; e, mais longe, só o ponto de onde sai
 * alguma viagem conhecida que chega ao destino e que NÃO embarca num ponto mais perto já escolhido
 * (a mesma viagem a partir de vários pontos fica com o mais perto: os outros não mudam a resposta).
 * `candidates` vem do mais perto ao mais longe.
 */
export function usefulCandidates(candidates: readonly Candidate[], query: JourneyQuery, index: StopIndex): Candidate[] {
  const covered = new Set<number>();
  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    const serving = servingTripsAt(index, candidate.stopId, query.to, query.toRadiusM);
    const near = candidate.distanceM === null || candidate.distanceM <= ALWAYS_CONSULT_RADIUS_M;
    if (!near && !serving.some((tripId) => !covered.has(tripId))) continue;
    kept.push(candidate);
    for (const tripId of serving) covered.add(tripId);
  }
  return kept;
}

function distanceFrom(from: LatLng | null, index: StopIndex, stopId: number): number | null {
  const stop = index.getStop(stopId);
  return from && stop ? distanceMeters(from, stop) : null;
}

/** Uma viagem que serve a partir de um ponto candidato. */
interface Evaluation {
  candidate: Candidate;
  live: LiveDepartures;
  tripDepartures: TripDepartures;
  trip: Trip;
  /** Índice base 0 do embarque na lista da viagem. */
  boardIndex: number;
  alightIndex: number;
  alightDistanceM: number;
}

/** Índice (base 0) do embarque: o `stopSequence` da base, se confere; senão a primeira ocorrência. */
function boardingIndex(trip: Trip, stopId: number, stopSequence: number): number {
  if (trip.stops[stopSequence - 1]?.id === stopId) return stopSequence - 1;
  return trip.stops.findIndex((s) => s.id === stopId);
}

/** O ponto depois do embarque mais perto do destino, dentro do raio. Empate: o primeiro. */
function bestAlight(
  trip: Trip,
  boardIndex: number,
  to: LatLng,
  radiusM: number,
): { index: number; distanceM: number } | null {
  let best: { index: number; distanceM: number } | null = null;
  for (let i = boardIndex + 1; i < trip.stops.length; i++) {
    const stop = trip.stops[i];
    if (!stop) continue;
    const d = distanceMeters(to, stop);
    if (d <= radiusM && (!best || d < best.distanceM)) best = { index: i, distanceM: d };
  }
  return best;
}

/** Negativo quando `a` é o melhor embarque: mais perto da origem; empate, antes na viagem. */
function compareBoarding(a: Evaluation, b: Evaluation): number {
  const da = a.candidate.distanceM;
  const db = b.candidate.distanceM;
  if (da !== null && db !== null && da !== db) return da - db;
  return a.boardIndex - b.boardIndex;
}

// ------------------------------------------------------------------ horas

function localDayNumber(instantMs: number): number {
  return Math.floor((instantMs + OFFSET_MS) / DAY_MS);
}

function localMidnight(instantMs: number): number {
  return localDayNumber(instantMs) * DAY_MS - OFFSET_MS;
}

function clockOf(instantMs: number): string {
  const local = (((instantMs + OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  const s = Math.floor(local / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

// --------------------------------------------------------------- partidas

interface TimedDeparture {
  atMs: number;
  dto: JourneyDepartureDto;
}

function mapDepartures(e: Evaluation, now: number): TimedDeparture[] {
  // "Hoje" e `nextDay` são relativos ao dia em que a base respondeu.
  const midnight = localMidnight(Date.parse(e.live.data.serverTime));
  const boardingSequence = e.boardIndex + 1;
  const result: TimedDeparture[] = [];
  for (const d of e.tripDepartures.departures) {
    const atMs = midnight + d.secondsOfDay * 1000 + (d.nextDay ? DAY_MS : 0);
    const base = {
      tripId: e.trip.id,
      feedId: d.feedId,
      at: new Date(atMs).toISOString(),
      clock: clockOf(atMs),
      tomorrow: localDayNumber(atMs) > localDayNumber(now),
    };
    if (d.kind === "real" && d.vehicle) {
      const raw = boardingSequence - d.vehicle.nextStopSequence;
      const gpsMs = Date.parse(d.vehicle.gpsAt);
      result.push({
        atMs,
        dto: {
          ...base,
          kind: "real",
          vehicleId: d.vehicle.vehicleId,
          stopsAway: Math.max(0, raw),
          atOrPastBoarding: raw <= 0,
          gpsAt: d.vehicle.gpsAt,
          gpsAgeSeconds: Math.max(0, Math.round((now - gpsMs) / 1000)),
        },
      });
    } else {
      // Horário de tabela que já passou (dado guardado mais velho que agora) não é mais partida.
      if (atMs < now) continue;
      result.push({ atMs, dto: { ...base, kind: "table" } });
    }
  }
  return result;
}

// ---------------------------------------------------------------- cálculo

export function computeJourneys(input: ComputeInput): JourneyResponse {
  const { query, index, live, now } = input;
  const candidates: Candidate[] = input.candidateStopIds
    ? input.candidateStopIds.map((stopId) => ({
        stopId,
        distanceM: distanceFrom(query.from, index, stopId),
      }))
    : resolveCandidates(query, index);

  const unknownTrips = new Set<number>();
  const failedStops: number[] = [];
  const servingAt = new Map<number, Evaluation[]>();
  const bestByTrip = new Map<number, Evaluation>();
  let oldestFetchedAt: number | null = null;
  let anyStale = false;

  for (const candidate of candidates) {
    const stopLive = live.get(candidate.stopId);
    if (!stopLive) {
      failedStops.push(candidate.stopId);
      continue;
    }
    anyStale ||= stopLive.stale;
    if (oldestFetchedAt === null || stopLive.fetchedAt < oldestFetchedAt) {
      oldestFetchedAt = stopLive.fetchedAt;
    }
    const serving: Evaluation[] = [];
    for (const td of stopLive.data.trips) {
      const trip = index.getTrip(td.tripId);
      if (!trip) {
        unknownTrips.add(td.tripId);
        continue;
      }
      const boardIndex = boardingIndex(trip, candidate.stopId, td.stopSequence);
      if (boardIndex < 0) continue; // a lista da viagem não tem o ponto: não dá para dizer que serve
      const alight = bestAlight(trip, boardIndex, query.to, query.toRadiusM);
      if (!alight) continue; // destino fora do raio, ou só antes do embarque (sentido errado)
      const evaluation: Evaluation = {
        candidate,
        live: stopLive,
        tripDepartures: td,
        trip,
        boardIndex,
        alightIndex: alight.index,
        alightDistanceM: alight.distanceM,
      };
      serving.push(evaluation);
      const current = bestByTrip.get(trip.id);
      if (!current || compareBoarding(evaluation, current) < 0) bestByTrip.set(trip.id, evaluation);
    }
    servingAt.set(candidate.stopId, serving);
  }

  const boardingDto = (c: Candidate): BoardingStopDto => {
    const stop = index.getStop(c.stopId);
    return {
      stopId: c.stopId,
      name: stop?.name ?? live.get(c.stopId)?.data.stopName ?? "",
      lat: stop?.lat ?? 0,
      lng: stop?.lng ?? 0,
      distanceFromOriginM: c.distanceM === null ? null : Math.round(c.distanceM),
    };
  };

  // Agrupa por linha + sentido + ponto de embarque.
  const groups = new Map<string, Evaluation[]>();
  for (const e of bestByTrip.values()) {
    const td = e.tripDepartures;
    const key = `${td.routeNumber}:${td.directionId}:${e.candidate.stopId}`;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }

  const options: { dto: JourneyOptionDto; nextAt: number | null }[] = [];
  for (const [id, evaluations] of groups) {
    evaluations.sort((a, b) => a.trip.id - b.trip.id);
    const first = evaluations[0];
    if (!first) continue;
    const variants: JourneyVariantDto[] = evaluations.map((e) => {
      const stop = e.trip.stops[e.alightIndex];
      const alight: AlightStopDto = {
        stopId: stop?.id ?? 0,
        name: stop?.name ?? "",
        lat: stop?.lat ?? 0,
        lng: stop?.lng ?? 0,
        sequence: e.alightIndex + 1,
        distanceToDestinationM: Math.round(e.alightDistanceM),
      };
      return {
        tripId: e.trip.id,
        headsign: e.tripDepartures.headsign,
        boardingSequence: e.boardIndex + 1,
        alight,
        stopsToAlight: e.alightIndex - e.boardIndex,
      };
    });
    const nearest = [...variants].sort(
      (a, b) => a.alight.distanceToDestinationM - b.alight.distanceToDestinationM,
    )[0];
    if (!nearest) continue;

    const timed = evaluations
      .flatMap((e) => mapDepartures(e, now))
      .sort((a, b) => a.atMs - b.atMs || a.dto.tripId - b.dto.tripId);
    const all = timed.map((t) => t.dto);
    const today = all.filter((d) => !d.tomorrow);
    const tomorrow = all.filter((d) => d.tomorrow);
    const td = first.tripDepartures;

    options.push({
      nextAt: timed[0]?.atMs ?? null,
      dto: {
        id,
        routeId: td.routeId,
        routeNumber: td.routeNumber,
        routeName: td.routeName,
        color: td.color,
        directionId: td.directionId,
        boarding: boardingDto(first.candidate),
        alight: nearest.alight,
        variants,
        hasRealVehicle: all.some((d) => d.kind === "real"),
        next: all[0] ?? null,
        following: all[1] ?? null,
        lastToday: today.at(-1) ?? null,
        firstTomorrow: today.length === 0 ? (tomorrow[0] ?? null) : null,
        today,
        tomorrow,
      },
    });
  }

  options.sort((a, b) => {
    if (a.nextAt !== b.nextAt) {
      if (a.nextAt === null) return 1;
      if (b.nextAt === null) return -1;
      return a.nextAt - b.nextAt;
    }
    return a.dto.id.localeCompare(b.dto.id);
  });

  const usedStopIds = new Set(options.map((o) => o.dto.boarding.stopId));

  const candidateDtos: CandidateStopDto[] = candidates.map((c) => {
    const stop = index.getStop(c.stopId);
    const stopLive = live.get(c.stopId);
    const trips = stopLive?.data.trips ?? [];
    const serving = servingAt.get(c.stopId) ?? [];
    return {
      stopId: c.stopId,
      name: stop?.name ?? stopLive?.data.stopName ?? "",
      lat: stop?.lat ?? null,
      lng: stop?.lng ?? null,
      distanceFromOriginM: c.distanceM === null ? null : Math.round(c.distanceM),
      live: !stopLive ? "unavailable" : stopLive.stale ? "stale" : "ok",
      linesTotal: new Set(trips.map((t) => t.routeNumber)).size,
      tripsTotal: trips.length,
      linesServing: new Set(serving.map((e) => e.tripDepartures.routeNumber)).size,
      tripsServing: serving.length,
      tripsUnknown: trips.filter((t) => !index.hasTrip(t.tripId)).length,
      usedForBoarding: usedStopIds.has(c.stopId),
    };
  });

  const used = candidates
    .filter((c) => usedStopIds.has(c.stopId))
    .map(boardingDto)
    .sort(
      (a, b) =>
        (a.distanceFromOriginM ?? Infinity) - (b.distanceFromOriginM ?? Infinity) ||
        a.stopId - b.stopId,
    );

  return {
    generatedAt: new Date(now).toISOString(),
    request: {
      from: query.from,
      fromStops: query.fromStops,
      to: query.to,
      fromRadiusM: query.fromRadiusM,
      toRadiusM: query.toRadiusM,
    },
    freshness: {
      oldestLiveAgeSeconds:
        oldestFetchedAt === null ? null : Math.max(0, Math.round((now - oldestFetchedAt) / 1000)),
      anyStale,
    },
    completeness: {
      complete: unknownTrips.size === 0 && failedStops.length === 0,
      missingTrips: unknownTrips.size,
      failedStops,
      pendingStops: [],
      tripLimitReached: false,
    },
    boarding: { used, candidates: candidateDtos, skippedStops: 0 },
    options: options.map((o) => o.dto),
  };
}
