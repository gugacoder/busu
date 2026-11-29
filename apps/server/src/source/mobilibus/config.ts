/** Configuração fixa da fonte de dados (Mobilibus). */

export const MOBILIBUS_BASE_URL = "https://mobilibus.com/api/";

/** Projeto de Juiz de Fora na Mobilibus. */
export const MOBILIBUS_PROJECT_ID = 916;

export const MOBILIBUS_USER_AGENT =
  "busu/0.1 (app pessoal de horarios de onibus; 1 chamada por vez)";

/** Pausa mínima entre o fim de uma chamada e o início da próxima. */
export const DEFAULT_MIN_PAUSE_MS = 1000;

/** Tempo limite de cada chamada à base. */
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Validade do cache longo: routes, timetable, trip-details. */
export const DEFAULT_LONG_TTL_MS = 24 * 60 * 60 * 1000;

/** Validade do cache curto: departures (o GPS só se renova a cada 20-40 s). */
export const DEFAULT_SHORT_TTL_MS = 20 * 1000;
