/**
 * Orquestrador de "de X para Y": busca, pela fonte com cache (e pela fila dela), o
 * que falta para o cálculo puro: as partidas ao vivo dos pontos candidatos e as
 * listas de pontos das viagens que o índice ainda não conhece. Uma chamada por vez,
 * sempre em sequência: nada de paralelo por fora da fila.
 *
 * Cada pedido tem um TEMPO (`timeBudgetMs`): a base responde uma chamada por vez, com pausa,
 * e um lugar movimentado ou um raio grande pede dezenas delas. Quando o tempo acaba, o pedido
 * responde com o que já sabe (marcado incompleto) e o que faltou continua sendo buscado em
 * segundo plano, pela mesma fila: o próximo pedido já encontra. O tempo inclui a espera pela vaga
 * da conta e pela fila. O segundo plano ocupa no máximo 1 vaga, revezando entre as contas.
 */

import type { LoadContext } from "../cache/cached-loader.ts";
import { isSourceBusy, SourceBusyError, withDeadline } from "../source/busy.ts";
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
/** Quanto disso cabe a uma conta: ninguém enche sozinho a fila de segundo plano. */
export const MAX_BACKLOG_PER_OWNER = 40;
/** O dono das chamadas de segundo plano (nenhum e-mail é assim). */
const BACKGROUND: LoadContext = { owner: "(segundo plano)" };

export interface JourneyServiceOptions {
  source: MobilibusSource;
  index: StopIndex;
  now?: () => number;
  maxNewTripsPerRequest?: number;
  /** Tempo de cada pedido para chamar a base, em ms (padrão 12 s; `Infinity` = sem limite, nada vai para segundo plano). */
  timeBudgetMs?: number;
}

export interface JourneyService {
  /**
   * `owner`: a conta que pede. Lança `SourceBusyError` quando a fonte está ocupada e não há partida
   * nenhuma para mostrar (o app então mantém o que já tinha na tela).
   */
  plan(query: JourneyQuery, owner?: string): Promise<JourneyResponse>;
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
  // as contas se revezam: quem acabou de ser atendida vai para o fim do Map
  type Job = () => Promise<void>;
  const backlog = new Map<string | undefined, Job[]>();
  const queued = new Set<string>();
  let draining: Promise<void> | null = null;

  function nextJob(): Job | undefined {
    for (const [owner, jobs] of backlog) {
      const job = jobs.shift();
      backlog.delete(owner);
      if (jobs.length > 0) backlog.set(owner, jobs);
      return job;
    }
    return undefined;
  }
  async function drain(): Promise<void> {
    for (let job = nextJob(); job; job = nextJob()) await job();
    draining = null;
  }
  function later(owner: string | undefined, key: string, job: () => Promise<unknown>): void {
    const jobs = backlog.get(owner) ?? [];
    if (queued.has(key) || queued.size >= MAX_BACKLOG || (owner !== undefined && jobs.length >= MAX_BACKLOG_PER_OWNER)) return;
    queued.add(key);
    jobs.push(async () => {
      try {
        await job();
      } catch {
        // falhou em segundo plano: o próximo pedido tenta de novo
      } finally {
        queued.delete(key);
      }
    });
    backlog.set(owner, jobs);
    draining ??= drain();
  }

  async function readDepartures(stopId: number, context: LoadContext): Promise<{ entry: LiveDepartures; busy: boolean }> {
    const cached = await source.departures(stopId, context);
    const busy = cached.busy === true;
    const recentEnough = cached.ageMs <= LIVE_REUSE_MAX_AGE_MS;
    const entry: LiveDepartures = {
      data: cached.data,
      fetchedAt: cached.fetchedAt,
      // fonte ocupada não é falha dela: o que foi lido há pouco vale como no pedido que ficou sem tempo
      stale: cached.stale && !(busy && recentEnough),
    };
    if (recentEnough) recent.set(stopId, entry);
    return { entry, busy };
  }
  async function learnTrip(tripId: number, context: LoadContext): Promise<void> {
    if (!index.hasTrip(tripId)) index.addTrip((await source.tripDetails(tripId, context)).data);
  }

  return {
    idle: async () => {
      while (draining) await draining;
    },

    plan: (query, owner) =>
      withDeadline(timeBudgetMs, async (signal) => {
        const context: LoadContext = { signal, ...(owner !== undefined ? { owner } : {}) };
        const startedAt = now();
        const outOfTime = () => signal.aborted || now() - startedAt >= timeBudgetMs;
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
        const readLater = (stopId: number) => later(owner, `departures-${stopId}`, () => readDepartures(stopId, BACKGROUND));
        /** Sem tempo ou sem vaga: vale o que foi lido há pouco; senão o ponto fica para o próximo pedido. */
        const keepOrWait = (stopId: number) => {
          const kept = recent.get(stopId);
          if (kept) live.set(stopId, kept);
          else pending.add(stopId);
          readLater(stopId);
        };
        for (const stopId of order) {
          if (outOfTime()) {
            keepOrWait(stopId);
            continue;
          }
          try {
            const { entry, busy } = await readDepartures(stopId, context);
            live.set(stopId, entry);
            if (busy) readLater(stopId);
          } catch (error) {
            if (isSourceBusy(error)) keepOrWait(stopId);
            // sem partidas deste ponto: o cálculo o marca como falha
          }
        }

        if (live.size === 0 && pending.size > 0) throw new SourceBusyError("full");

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
          try {
            await learnTrip(tripId, context);
          } catch (error) {
            if (isSourceBusy(error)) break;
            // fica desconhecida: entra em `completeness.missingTrips`
          }
          tried++;
        }
        // o que não coube no tempo deste pedido continua em segundo plano
        for (const tripId of toFetch.slice(tried)) later(owner, `trip-details-${tripId}`, () => learnTrip(tripId, BACKGROUND));

        const response = computeJourneys({ query, index, live, now: now(), candidateStopIds });
        const { completeness } = response;
        completeness.tripLimitReached = wanted.length > tried;
        // ponto que ficou sem tempo não é falha da base
        completeness.failedStops = completeness.failedStops.filter((stopId) => !pending.has(stopId));
        completeness.pendingStops = [...pending];
        response.boarding.skippedStops = all.length - candidates.length;
        return response;
      }),
  };
}
