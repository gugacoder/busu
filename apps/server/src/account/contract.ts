/**
 * Contrato dos dados de conta (`GET` e `PUT /api/account`): o que hoje a pessoa guarda no app
 * (trajetos, lugares com nome e tema), agora por conta. Os formatos são os mesmos do front
 * (`apps/web/src/journeys/saved.ts` e `apps/web/src/places/saved-places.ts`).
 */

export interface AccountPlace {
  name: string;
  lat: number;
  lng: number;
}

export interface AccountJourney {
  id: string;
  nickname: string;
  origin: AccountPlace & { stopIds: number[] };
  destination: AccountPlace;
  destinationRadiusM: number;
  myLines: string[];
  originRadiusM?: number;
}

export type AccountTheme = "light" | "auto" | "dark";

export interface AccountData {
  journeys: AccountJourney[];
  places: AccountPlace[];
  /** `null`: a pessoa ainda não escolheu tema nesta conta. */
  theme: AccountTheme | null;
}

/** Resposta de `GET /api/account` e de um `PUT` aceito. */
export interface AccountResponse extends AccountData {
  email: string;
  /** Sobe 1 a cada gravação. O `PUT` manda o `rev` que conhecia em `baseRev`. */
  rev: number;
  /** Quando foi a última gravação (ISO), ou `null` se nunca houve. */
  updatedAt: string | null;
}

/** Corpo de `PUT /api/account`: os dados inteiros, mais o `rev` em que o aparelho se baseou. */
export interface AccountPutRequest extends AccountData {
  baseRev: number;
}

/** `409`: outro aparelho gravou antes. Vem o estado atual, para o app juntar e tentar de novo. */
export interface AccountConflictResponse {
  error: string;
  account: AccountResponse;
}

export interface AccountErrorResponse {
  error: string;
}
