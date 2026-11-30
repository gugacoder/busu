import { isSourceBusy, SourceBusyError } from "../source/busy.ts";
import { createOwnerSlots } from "../source/owner-slots.ts";
import type { CacheEntry, CacheStore } from "./cache-store.ts";

/** Dado devolvido pelo cache, com a idade e a marca de velho. */
export interface Cached<T> {
  data: T;
  /** Instante (ms desde a época) em que o dado foi lido da fonte. */
  fetchedAt: number;
  ageMs: number;
  /** `true` quando não deu para buscar e este é o dado guardado, vencido. */
  stale: boolean;
  /** Com `stale`: a fonte não falhou; estava ocupada, ou o prazo do pedido venceu antes. */
  busy?: boolean;
}

/** Em nome de quem se busca, e até quando vale esperar. */
export interface LoadContext {
  /** Conta (ou o segundo plano). Cada dono tem no máximo 1 chamada pendente; sem dono, não há esse limite. */
  owner?: string;
  /** Abortado: este pedido para de esperar. Quem divide a mesma chamada continua. */
  signal?: AbortSignal;
}

export interface CachedLoader {
  /**
   * Devolve o dado guardado se ainda estiver dentro de `ttlMs` (sem ocupar vaga); senão busca com
   * `loader`. Pedidos simultâneos da mesma chave viram uma ida só à fonte. Se a busca falhar ou a
   * fonte estiver ocupada e houver dado guardado (mesmo vencido), devolve-o com `stale: true`.
   * O `signal` passado ao `loader` aborta quando ninguém mais espera por aquela chamada.
   */
  load<T>(
    key: string,
    ttlMs: number,
    loader: (signal: AbortSignal) => Promise<T>,
    context?: LoadContext,
  ): Promise<Cached<T>>;
}

/** Uma chamada que já entrou na fila da fonte. Quem ainda espera a vaga da conta não é um `Flight`. */
interface Flight {
  promise: Promise<Cached<unknown>>;
  waiters: number;
  controller: AbortController;
}

export function createCachedLoader(options: {
  store: CacheStore;
  now?: () => number;
}): CachedLoader {
  const { store } = options;
  const now = options.now ?? (() => Date.now());
  const slots = createOwnerSlots();
  const flights = new Map<string, Flight>();
  /** Leituras do cache em andamento, por chave: se uma busca da mesma chave gravar no meio, elas são refeitas. */
  const reading = new Map<string, Set<{ outdated: boolean }>>();

  async function readEntry(key: string): Promise<CacheEntry | undefined> {
    try {
      return await store.get(key);
    } catch {
      return undefined; // cache ilegível não derruba o pedido
    }
  }

  /** Lê o cache. `outdated`: uma busca da mesma chave terminou bem durante a leitura. */
  async function readTracked(key: string): Promise<{ entry: CacheEntry | undefined; outdated: boolean }> {
    const mark = { outdated: false };
    const marks = reading.get(key) ?? new Set();
    marks.add(mark);
    reading.set(key, marks);
    const entry = await readEntry(key);
    marks.delete(mark);
    if (marks.size === 0) reading.delete(key);
    return { entry, outdated: mark.outdated };
  }

  /** Começa a busca. A vaga da conta (`release`) fica presa até ela terminar, mesmo que o pedido desista. */
  function startFlight<T>(
    key: string,
    loader: (signal: AbortSignal) => Promise<T>,
    release: (() => void) | undefined,
  ): Flight {
    const controller = new AbortController();
    const run = async (): Promise<Cached<unknown>> => {
      try {
        const data = await loader(controller.signal);
        const fetchedAt = now();
        try {
          await store.set(key, { value: data, storedAt: fetchedAt });
        } catch {
          // falha ao guardar não invalida o dado fresco
        }
        // só quem lia esta chave relê; uma recusa ou falha não gravou nada, então não muda leitura nenhuma
        for (const mark of reading.get(key) ?? []) mark.outdated = true;
        return { data, fetchedAt, ageMs: 0, stale: false };
      } finally {
        flights.delete(key);
        release?.();
      }
    };
    // `run` só começa depois de a chamada estar em `flights`, para a limpeza nunca vir antes do registro
    const flight: Flight = { promise: Promise.resolve().then(run), waiters: 0, controller };
    flight.promise.catch(() => undefined); // todos podem ter desistido
    flights.set(key, flight);
    return flight;
  }

  /** Espera a chamada ou o sinal, o que vier primeiro; o último a desistir a tira da fila. */
  async function join(flight: Flight, signal: AbortSignal | undefined): Promise<Cached<unknown>> {
    flight.waiters += 1;
    let onAbort = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new SourceBusyError("deadline"));
    });
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await Promise.race([flight.promise, aborted]);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      flight.waiters -= 1;
      if (flight.waiters === 0) flight.controller.abort();
    }
  }

  return {
    async load<T>(
      key: string,
      ttlMs: number,
      loader: (signal: AbortSignal) => Promise<T>,
      context: LoadContext = {},
    ): Promise<Cached<T>> {
      const { owner, signal } = context;
      let entry: CacheEntry | undefined;
      let release: (() => void) | undefined;
      try {
        for (;;) {
          const read = await readTracked(key);
          entry = read.entry;
          if (entry) {
            const age = now() - entry.storedAt;
            if (age >= 0 && age < ttlMs) {
              return { data: entry.value as T, fetchedAt: entry.storedAt, ageMs: age, stale: false };
            }
          }
          if (read.outdated) continue;

          let flight = flights.get(key);
          if (!flight) {
            if (owner !== undefined && !release) {
              // A espera pela vaga fica fora da chamada compartilhada: outra conta que queira a mesma
              // chave não herda a fila desta. Com a vaga na mão, confere tudo de novo.
              release = await slots.acquire(owner, signal);
              continue;
            }
            flight = startFlight(key, loader, release);
            release = undefined; // agora é da busca
          }
          release?.(); // a mesma busca já está em andamento: esta vaga não é necessária
          release = undefined;
          try {
            return (await join(flight, signal)) as Cached<T>;
          } catch (error) {
            // a chamada saiu da fila porque os outros desistiram bem quando este chegou
            if (isSourceBusy(error) && error.reason === "deadline" && !signal?.aborted) continue;
            throw error;
          }
        }
      } catch (error) {
        if (!entry) throw error;
        return {
          data: entry.value as T,
          fetchedAt: entry.storedAt,
          ageMs: Math.max(0, now() - entry.storedAt),
          stale: true,
          ...(isSourceBusy(error) ? { busy: true } : {}),
        };
      } finally {
        release?.();
      }
    },
  };
}
