/*
  O trajeto guardado: "de X para Y", com o apelido que a pessoa deu.
  A cópia de trabalho mora no aparelho (localStorage), para abrir sem rede; com sessão, a verdade é
  a conta no servidor (src/account/sync.ts leva cada mudança para lá). As linhas não são guardadas: quem diz quais servem é a API,
  a cada consulta. Guarda-se apenas quais delas a pessoa marcou como "minhas".
*/

import { touchLocal } from "../lib/local-changes.ts";

export interface SavedPlace {
  /** Como a pessoa lê o lugar ("Rua Orlando Riani, 336", "Centro"). */
  name: string;
  lat: number;
  lng: number;
}

export interface SavedOrigin extends SavedPlace {
  /** Pontos de embarque já escolhidos. Vazio = o servidor procura os pontos em volta da coordenada. */
  stopIds: number[];
}

export interface SavedJourney {
  id: string;
  /** O nome que a pessoa deu ("Descendo"). */
  nickname: string;
  origin: SavedOrigin;
  destination: SavedPlace;
  /** Até quantos metros do destino uma linha pode deixar e ainda servir. */
  destinationRadiusM: number;
  /** Números das linhas que a pessoa marcou como dela; as outras aparecem com "+ nova". */
  myLines: string[];
  /**
   * Até quantos metros da origem procurar pontos de embarque. Com este campo, a origem vale como LUGAR:
   * o servidor procura os pontos em volta da coordenada, e os `stopIds` não entram no pedido.
   * Sem ele (trajetos antigos): os `stopIds` escolhidos; se não houver nenhum, 250 m em volta da origem.
   */
  originRadiusM?: number;
}

/** O raio em que a origem procura pontos, e os degraus de "procurar pontos mais longe". */
export const DEFAULT_ORIGIN_RADIUS_M = 250;
export const ORIGIN_RADIUS_STEPS_M = [250, 500, 1000] as const;

/** O próximo degrau acima de `radiusM`, ou null no último. */
export function widerOriginRadius(radiusM: number): number | null {
  return ORIGIN_RADIUS_STEPS_M.find((r) => r > radiusM) ?? null;
}

export const JOURNEYS_KEY = "busu:trajetos";
const VERSION = 1;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function isPlace(v: unknown): v is SavedPlace {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  return isStr(p["name"]) && isNum(p["lat"]) && isNum(p["lng"]);
}

export function isSavedJourney(v: unknown): v is SavedJourney {
  if (typeof v !== "object" || v === null) return false;
  const j = v as Record<string, unknown>;
  const origin = j["origin"] as Record<string, unknown> | undefined;
  return (
    isStr(j["id"]) &&
    isStr(j["nickname"]) &&
    isPlace(origin) &&
    Array.isArray(origin["stopIds"]) &&
    origin["stopIds"].every(isNum) &&
    isPlace(j["destination"]) &&
    isNum(j["destinationRadiusM"]) &&
    (j["originRadiusM"] === undefined || (isNum(j["originRadiusM"]) && j["originRadiusM"] > 0)) &&
    Array.isArray(j["myLines"]) &&
    j["myLines"].every((l) => typeof l === "string")
  );
}

/** Lê os trajetos guardados. Qualquer coisa estragada no armazenamento vira lista vazia, nunca erro. */
export function readJourneys(storage?: Pick<Storage, "getItem">): SavedJourney[] {
  try {
    const raw = (storage ?? localStorage).getItem(JOURNEYS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { version?: unknown; journeys?: unknown };
    if (parsed.version !== VERSION || !Array.isArray(parsed.journeys)) return [];
    return parsed.journeys.filter(isSavedJourney);
  } catch {
    return [];
  }
}

export function saveJourneys(journeys: SavedJourney[], storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStorage).setItem(JOURNEYS_KEY, JSON.stringify({ version: VERSION, journeys }));
  } catch {
    // modo privado ou armazenamento cheio: os trajetos valem só nesta sessão
  }
  if (!storage) touchLocal();
}
