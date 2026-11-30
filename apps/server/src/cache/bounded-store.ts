import type { CacheEntry, CacheStore } from "./cache-store.ts";

/**
 * Memória com teto: ao passar do limite, sai o que foi guardado há mais tempo. Com `maxAgeMs`, cada
 * entrada é apagada esse tempo depois de guardada, mesmo que ninguém use o cache de novo.
 */
export function createBoundedStore(
  maxEntries: number,
  options: { maxAgeMs?: number } = {},
): CacheStore & { delete(key: string): void; readonly size: number } {
  const { maxAgeMs } = options;
  const map = new Map<string, CacheEntry>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function drop(key: string): void {
    clearTimeout(timers.get(key));
    timers.delete(key);
    map.delete(key);
  }

  return {
    get size() {
      return map.size;
    },
    async get(key) {
      return map.get(key);
    },
    async set(key, entry) {
      drop(key);
      map.set(key, entry);
      if (maxAgeMs !== undefined) {
        const timer = setTimeout(() => drop(key), maxAgeMs);
        (timer as { unref?: () => void }).unref?.(); // no Node, não segura o processo aberto
        timers.set(key, timer);
      }
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        drop(oldest);
      }
    },
    delete(key) {
      drop(key);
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
