/** Um valor guardado e o instante (ms desde a época) em que foi lido da fonte. */
export interface CacheEntry<T = unknown> {
  value: T;
  storedAt: number;
}

/**
 * Onde o cache guarda os dados. O núcleo só conhece esta interface; o que depende
 * de Node (disco) fica numa implementação à parte. Entradas vencidas NÃO são
 * apagadas: servem de reserva quando a base falha.
 */
export interface CacheStore {
  get(key: string): Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): Promise<void>;
  /** Chaves guardadas que começam com `prefix` (para reconstruir índices ao subir). */
  keys?(prefix: string): Promise<string[]>;
}
