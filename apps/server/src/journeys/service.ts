/**
 * Orquestrador de "de X para Y": busca, pela fonte com cache (e pela fila dela), o
 * que falta para o cálculo puro: as partidas ao vivo dos pontos candidatos e as
 * listas de pontos das viagens que o índice ainda não conhece. Uma chamada por vez,
 * sempre em sequência: nada de paralelo por fora da fila.
 *
 * Cada pedido tem um TEMPO (`timeBudgetMs`): a base responde uma chamada por vez, com pausa,
 * e um lugar movimentado ou um raio grande pede dezenas delas. Quando o tempo acaba, o pedido
 * responde com o que já sabe (marcado incompleto) e o que faltou continua sendo buscado em
 * segundo plano, pela mesma fila: o próximo pedido já encontra.
 */

import type { MobilibusSource } from "../source/mobilibus/source.ts";
import { computeJourneys, resolveCandidates, usefulCandidates, type JourneyQuery, type LiveDepartures } from "./compute.ts";
import type { JourneyResponse } from "./contract.ts";
import type { StopIndex } from "./stop-index.ts";

/** Quantas listas de pontos novas um pedido pode buscar (a primeira vez num ponto movimentado pede ~100). */
export const DEFAULT_MAX_NEW_TRIPS_PER_REQUEST = 150;
/** Quanto tempo um pedido pode gastar chamando a base antes de responder (o app desiste aos 20 s). */
export const DEFAULT_TIME_BUDGET_MS = 12_000;
/** Partidas de um ponto já lidas há até isto ainda servem a um pedido que ficou sem tempo. */
export const LIVE_REUSE_MAX_AGE_MS = 90_000;
/** Teto da fila de segundo plano (o que passar disso espera o próximo pedido). */
const MAX_BACKLOG = 400;

export interface JourneyServiceOptions {
  source: MobilibusSource;
  index: StopIndex;
  now?: () => number;
  maxNewTripsPerRequest?: number;
  /** Tempo de cada pedido para chamar a base, em ms (padrão 12 s; `Infinity` = sem limite, nada vai para segundo plano). */
  timeBudgetMs?: number;
}

export interface JourneyService {
  plan(query: JourneyQuery): Promise<JourneyResponse>;
  /** Espera o trabalho de segundo plano acabar (para teste). */
  idle(): Promise<void>;
}

export function createJourneyService(options: JourneyServiceOptions): JourneyService {
  const { source, index } = options;
  const now = options.now ?? (() => Date.now());
  const maxNewTrips = options.maxNewTripsPerRequest ?? DEFAULT_MAX_NEW_TRIPS_PER_REQUEST;
  const timeBudgetMs = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;

  /** As últimas partidas lidas de cada ponto (as que um pedido sem tempo pode reaproveitar). */
  const recent = new Map<number, LiveDepartures>();

  // ---- segundo plano: uma tarefa por vez, sem repetir a mesma chave
  const backlog: (() => Promise<void>)[] = [];
  const queued = new Set<string>();
  let draining: Promise<void> | null = null;

  async function drain(): Promise<void> {
    for (let job = backlog.shift(); job; job = backlog.shift()) await job();
    draining = null;
  }
  function later(key: string, job: () => Promise<unknown>): void {
    if (queued.has(key) || backlog.length >= MAX_BACKLOG) return;
    queued.add(key);
    backlog.push(async () => {
      try {
        await job();
      } catch {
        // falhou em segundo plano: o próximo pedido tenta de novo
      } finally {
        queued.delete(key);
      }
    });
    draining ??= drain();
  }

  async function readDepartures(stopId: number): Promise<LiveDepartures> {
    const cached = await source.departures(stopId);
    const entry: LiveDepartures = { data: cached.data, fetchedAt: cached.fetchedAt, stale: cached.stale };
    recent.set(stopId, entry);
    return entry;
  }
  async function learnTrip(tripId: number): Promise<void> {
    if (!index.hasTrip(tripId)) index.addTrip((await source.tripDetails(tripId)).data);
  }

  return {
    idle: async () => {
      while (draining) await draining;
    },

    async plan(query) {
      const startedAt = now();
      const outOfTime = () => now() - startedAt >= timeBudgetMs;
      for (const [stopId, entry] of recent) {
        if (startedAt - entry.fetchedAt > LIVE_REUSE_MAX_AGE_MS) recent.delete(stopId);
      }

      const all = resolveCandidates(query, index);
      // pontos escolhidos à mão valem todos; num raio, os de longe só entram se mudarem a resposta
      const candidates = query.fromStops ? all : usefulCandidates(all, query, index);
      const candidateStopIds = candidates.map((c) => c.stopId);

      // Quem nunca foi lido (ou foi há mais tempo) vai primeiro; em empate, o mais perto.
      const order = [...candidateStopIds].sort(
        (a, b) => (recent.get(a)?.fetchedAt ?? -Infinity) - (recent.get(b)?.fetchedAt ?? -Infinity),
      );
      const live = new Map<number, LiveDepartures>();
      const pending = new Set<number>();
      for (const stopId of order) {
        if (outOfTime()) {
          // sem tempo: vale o que foi lido há pouco; senão o ponto fica para o próximo pedido
          const kept = recent.get(stopId);
          if (kept) live.set(stopId, kept);
          else pending.add(stopId);
          later(`departures-${stopId}`, () => readDepartures(stopId));
          continue;
        }
        try {
          live.set(stopId, await readDepartures(stopId));
        } catch {
          // sem partidas deste ponto: o cálculo o marca como falha
        }
      }

      // Viagens novas: primeiro as com ônibus de verdade, depois na ordem em que apareceram.
      const real: number[] = [];
      const table: number[] = [];
      const seen = new Set<number>();
      for (const stopLive of live.values()) {
        for (const td of stopLive.data.trips) {
          if (seen.has(td.tripId) || index.hasTrip(td.tripId)) continue;
          seen.add(td.tripId);
          (td.departures.some((d) => d.kind === "real") ? real : table).push(td.tripId);
        }
      }
      const wanted = [...real, ...table];
      const toFetch = wanted.slice(0, Math.max(0, maxNewTrips));
      let tried = 0;
      for (const tripId of toFetch) {
        if (outOfTime()) break;
        tried++;
        try {
          await learnTrip(tripId);
        } catch {
          // fica desconhecida: entra em `completeness.missingTrips`
        }
      }
      // o que não coube no tempo deste pedido continua em segundo plano
      for (const tripId of toFetch.slice(tried)) later(`trip-details-${tripId}`, () => learnTrip(tripId));

      const response = computeJourneys({ query, index, live, now: now(), candidateStopIds });
      const { completeness } = response;
      completeness.tripLimitReached = wanted.length > tried;
      // ponto que ficou sem tempo não é falha da base
      completeness.failedStops = completeness.failedStops.filter((stopId) => !pending.has(stopId));
      completeness.pendingStops = [...pending];
      response.boarding.skippedStops = all.length - candidates.length;
      return response;
    },
  };
}
