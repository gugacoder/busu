import type { CacheEntry, CacheStore } from "./cache-store.ts";

/** Memória com teto: ao passar do limite, sai o que foi guardado há mais tempo. */
export function createBoundedStore(maxEntries: number): CacheStore & { delete(key: string): void } {
  const map = new Map<string, CacheEntry>();
  return {
    async get(key) {
      return map.get(key);
    },
    async set(key, entry) {
      map.delete(key);
      map.set(key, entry);
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
    delete(key) {
      map.delete(key);
    },
  };
}

/** Quantas respostas de pontos fora do índice ficam na memória (uma grande tem uns 70 KB de JSON). */
export const MAX_UNKNOWN_ENTRIES = 60;

/**
 * Só vai para `durable` (o disco) a chave que `isDurable` aceita; o resto fica numa memória pequena.
 * Serve para um ID de ponto inventado num pedido nunca virar arquivo.
 */
export function createSplitStore(options: {
  durable: CacheStore;
  isDurable: (key: string) => boolean;
  maxEntries?: number;
}): CacheStore {
  const { durable, isDurable } = options;
  const memory = createBoundedStore(options.maxEntries ?? MAX_UNKNOWN_ENTRIES);
  return {
    async get(key) {
      return (await memory.get(key)) ?? durable.get(key);
    },
    async set(key, entry) {
      if (!isDurable(key)) return memory.set(key, entry);
      memory.delete(key);
      return durable.set(key, entry);
    },
  };
}
