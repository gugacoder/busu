import { createCachedLoader } from "../../cache/cached-loader.ts";
import type { CacheEntry, CacheStore } from "../../cache/cache-store.ts";
import { DEFAULT_TTL_MS, MAX_CACHE_ENTRIES } from "./config.ts";
import type { GeocodePlace } from "./contract.ts";
import type { PhotonHttp } from "./http-client.ts";
import { fold, mapPhotonSearch } from "./mappers.ts";

export interface PhotonGeocoderOptions {
  http: PhotonHttp;
  /** Validade de uma busca guardada. Padrão: 10 minutos. */
  ttlMs?: number;
  /** Quantas buscas diferentes ficam na memória. */
  maxEntries?: number;
  now?: () => number;
}

/**
 * O geocodificador no nosso contrato. É a única peça que o resto do app precisa conhecer
 * do Photon: fila, cache e conversão ficam por trás.
 */
export interface Geocoder {
  /** Lugares de Juiz de Fora para um texto, o mais provável primeiro. Lança `PhotonError` quando o serviço falha. */
  search(text: string): Promise<GeocodePlace[]>;
}

/** Memória com teto: ao passar do limite, sai a busca guardada há mais tempo. */
function createBoundedStore(maxEntries: number): CacheStore {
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
  };
}

export function createPhotonGeocoder(options: PhotonGeocoderOptions): Geocoder {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const cache = createCachedLoader({
    store: createBoundedStore(options.maxEntries ?? MAX_CACHE_ENTRIES),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    async search(text) {
      const wanted = text.replace(/\s+/g, " ").trim();
      // "Rua Halfeld" e "rua halfeld " são a mesma busca
      const cached = await cache.load(fold(wanted), ttlMs, async () => mapPhotonSearch(await options.http.search(wanted)));
      return cached.data;
    },
  };
}
