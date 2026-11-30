import { createBoundedStore } from "../../cache/bounded-store.ts";
import { createCachedLoader } from "../../cache/cached-loader.ts";
import { withDeadline } from "../busy.ts";
import { DEFAULT_DEADLINE_MS, DEFAULT_TTL_MS, MAX_CACHE_ENTRIES, MAX_RETENTION_MS } from "./config.ts";
import type { GeocodePlace } from "./contract.ts";
import type { PhotonHttp } from "./http-client.ts";
import { fold, mapPhotonSearch } from "./mappers.ts";

export interface PhotonGeocoderOptions {
  http: PhotonHttp;
  /** Validade de uma busca guardada. Padrão: 10 minutos. */
  ttlMs?: number;
  /** Quantas buscas diferentes ficam na memória. */
  maxEntries?: number;
  /** Prazo total de cada busca, com a espera por vaga. Padrão: 9 s. */
  deadlineMs?: number;
  now?: () => number;
}

/**
 * O geocodificador no nosso contrato. É a única peça que o resto do app precisa conhecer
 * do Photon: fila, cache e conversão ficam por trás.
 */
export interface Geocoder {
  /**
   * Lugares de Juiz de Fora para um texto, o mais provável primeiro. `owner`: a conta que busca.
   * Lança `PhotonError` quando o serviço falha e `SourceBusyError` quando está ocupado.
   */
  search(text: string, owner?: string): Promise<GeocodePlace[]>;
}

export function createPhotonGeocoder(options: PhotonGeocoderOptions): Geocoder {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const cache = createCachedLoader({
    store: createBoundedStore(options.maxEntries ?? MAX_CACHE_ENTRIES, { maxAgeMs: MAX_RETENTION_MS }),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    async search(text, owner) {
      const wanted = text.replace(/\s+/g, " ").trim();
      // "Rua Halfeld" e "rua halfeld " são a mesma busca
      const cached = await withDeadline(options.deadlineMs ?? DEFAULT_DEADLINE_MS, (signal) =>
        cache.load(
          fold(wanted),
          ttlMs,
          async (flightSignal) => mapPhotonSearch(await options.http.search(wanted, flightSignal)),
          { signal, ...(owner !== undefined ? { owner } : {}) },
        ),
      );
      return cached.data;
    },
  };
}
