import type { CacheStore } from "./cache-store.ts";

/** Dado devolvido pelo cache, com a idade e a marca de velho. */
export interface Cached<T> {
  data: T;
  /** Instante (ms desde a época) em que o dado foi lido da fonte. */
  fetchedAt: number;
  ageMs: number;
  /** `true` quando a fonte falhou e este é o dado guardado, vencido. */
  stale: boolean;
}

export interface CachedLoader {
  /**
   * Devolve o dado guardado se ainda estiver dentro de `ttlMs`; senão busca com
   * `loader`. Pedidos simultâneos da mesma chave viram uma ida só à fonte. Se a
   * fonte falhar e houver dado guardado (mesmo vencido), devolve-o com `stale: true`.
   */
  load<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<Cached<T>>;
}

export function createCachedLoader(options: {
  store: CacheStore;
  now?: () => number;
}): CachedLoader {
  const { store } = options;
  const now = options.now ?? (() => Date.now());
  const inFlight = new Map<string, Promise<Cached<unknown>>>();

  async function run<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<Cached<T>> {
    let entry: Awaited<ReturnType<CacheStore["get"]>>;
    try {
      entry = await store.get(key);
    } catch {
      entry = undefined; // cache ilegível não derruba o pedido
    }

    if (entry) {
      const age = now() - entry.storedAt;
      if (age >= 0 && age < ttlMs) {
        return { data: entry.value as T, fetchedAt: entry.storedAt, ageMs: age, stale: false };
      }
    }

    try {
      const data = await loader();
      const fetchedAt = now();
      try {
        await store.set(key, { value: data, storedAt: fetchedAt });
      } catch {
        // falha ao guardar não invalida o dado fresco
      }
      return { data, fetchedAt, ageMs: 0, stale: false };
    } catch (error) {
      if (entry) {
        return {
          data: entry.value as T,
          fetchedAt: entry.storedAt,
          ageMs: Math.max(0, now() - entry.storedAt),
          stale: true,
        };
      }
      throw error;
    }
  }

  return {
    load<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<Cached<T>> {
      const existing = inFlight.get(key);
      if (existing) return existing as Promise<Cached<T>>;
      const promise = run(key, ttlMs, loader).finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    },
  };
}
