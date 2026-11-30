/** Configuração fixa do geocodificador (Photon, sobre os dados do OpenStreetMap). */

export const PHOTON_BASE_URL = "https://photon.komoot.io/api/";

/** Genérico de propósito: nada que identifique a pessoa ou o aparelho. */
export const PHOTON_USER_AGENT = "busu/0.1 (app de horarios de onibus; 1 chamada por vez)";

/** O centro de Juiz de Fora: o Photon dá preferência ao que fica perto daqui. */
export const JF_CENTER = { lat: -21.76, lng: -43.35 } as const;

/** A caixa em volta do município. */
export const JF_BBOX = { west: -43.6, south: -21.95, east: -43.15, north: -21.55 } as const;

export const JF_CITY = "Juiz de Fora";

/** Pausa mínima entre o fim de uma chamada e o início da próxima. */
export const DEFAULT_MIN_PAUSE_MS = 250;

/** Tempo limite de cada chamada. */
export const DEFAULT_TIMEOUT_MS = 8_000;

/** Validade do cache em memória. */
export const DEFAULT_TTL_MS = 10 * 60 * 1000;

/** Depois disto a busca é apagada da memória, mesmo sem outras buscas. O aviso de privacidade diz este prazo. */
export const MAX_RETENTION_MS = 60 * 60 * 1000;

/**
 * Quantos resultados pedir ao Photon. Bem mais do que se mostra: uma rua vem em muitos
 * trechos (a Rua Halfeld, em 15), e eles viram uma sugestão só.
 */
export const UPSTREAM_LIMIT = 30;

/** Quantas buscas diferentes o cache em memória guarda. */
export const MAX_CACHE_ENTRIES = 300;

/** Prazo total de uma busca, com a espera por vaga. Menor que os 10 s em que o app desiste. */
export const DEFAULT_DEADLINE_MS = 9_000;
