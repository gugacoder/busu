/** Dados por conta: leitura e gravação (`/api/account`), com validação e mensagens em português. */

import { ACCOUNT_BODY_LIMIT } from "../body-limit.ts";
import type { Hono } from "hono";
import { sha256Hex } from "../auth/crypto.ts";
import { type DocStore, StorageFullError } from "../auth/store.ts";
import type {
  AccountConflictResponse,
  AccountData,
  AccountErrorResponse,
  AccountJourney,
  AccountPlace,
  AccountResponse,
} from "./contract.ts";

export const MAX_ACCOUNT_JOURNEYS = 200;
export const MAX_ACCOUNT_PLACES = 200;
const MAX_TEXT = 200;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_TEXT;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parsePlace(v: unknown): AccountPlace | null {
  if (!isObj(v) || !isText(v["name"]) || !isNum(v["lat"]) || !isNum(v["lng"])) return null;
  if (Math.abs(v["lat"]) > 90 || Math.abs(v["lng"]) > 180) return null;
  return { name: v["name"], lat: v["lat"], lng: v["lng"] };
}

function parseJourney(v: unknown): AccountJourney | null {
  if (!isObj(v)) return null;
  const origin = parsePlace(v["origin"]);
  const destination = parsePlace(v["destination"]);
  const stopIds = isObj(v["origin"]) ? v["origin"]["stopIds"] : undefined;
  const myLines = v["myLines"];
  const originRadiusM = v["originRadiusM"];
  if (
    !isText(v["id"]) ||
    !isText(v["nickname"]) ||
    !origin ||
    !destination ||
    !Array.isArray(stopIds) ||
    stopIds.length > 100 ||
    !stopIds.every((id) => Number.isSafeInteger(id) && (id as number) >= 0) ||
    !isNum(v["destinationRadiusM"]) ||
    !Array.isArray(myLines) ||
    myLines.length > 200 ||
    !myLines.every((l) => typeof l === "string" && l.length <= 40) ||
    (originRadiusM !== undefined && !(isNum(originRadiusM) && originRadiusM > 0))
  ) {
    return null;
  }
  return {
    id: v["id"],
    nickname: v["nickname"],
    origin: { ...origin, stopIds: stopIds as number[] },
    destination,
    destinationRadiusM: v["destinationRadiusM"],
    myLines: myLines as string[],
    ...(originRadiusM !== undefined ? { originRadiusM: originRadiusM as number } : {}),
  };
}

/** Confere o corpo do `PUT` e devolve só os campos do contrato (o que vier a mais é ignorado). */
export function parseAccountPut(body: unknown): Result<AccountData & { baseRev: number }> {
  if (!isObj(body)) return { ok: false, error: "O corpo do pedido precisa ser um objeto JSON." };
  const { journeys, places, theme, baseRev } = body;
  if (!Number.isInteger(baseRev) || (baseRev as number) < 0) return { ok: false, error: '"baseRev" deve ser um número inteiro.' };
  if (!Array.isArray(journeys) || journeys.length > MAX_ACCOUNT_JOURNEYS) {
    return { ok: false, error: `"journeys" deve ser uma lista de até ${MAX_ACCOUNT_JOURNEYS} trajetos.` };
  }
  if (!Array.isArray(places) || places.length > MAX_ACCOUNT_PLACES) {
    return { ok: false, error: `"places" deve ser uma lista de até ${MAX_ACCOUNT_PLACES} lugares.` };
  }
  if (theme !== null && theme !== "light" && theme !== "auto" && theme !== "dark") {
    return { ok: false, error: '"theme" deve ser "light", "auto", "dark" ou null.' };
  }
  const parsedJourneys = journeys.map(parseJourney);
  if (parsedJourneys.some((j) => j === null)) return { ok: false, error: 'Há um trajeto fora do formato em "journeys".' };
  const parsedPlaces = places.map(parsePlace);
  if (parsedPlaces.some((p) => p === null)) return { ok: false, error: 'Há um lugar fora do formato em "places".' };
  return {
    ok: true,
    value: {
      baseRev: baseRev as number,
      journeys: parsedJourneys as AccountJourney[],
      places: parsedPlaces as AccountPlace[],
      theme,
    },
  };
}

interface AccountRecord extends AccountData {
  email: string;
  rev: number;
  updatedAt: string | null;
}

/** O texto recebido cabia no limite, mas o JSON que seria gravado não cabe. */
export class AccountTooLargeError extends Error {}

export interface AccountService {
  read(email: string): Promise<AccountResponse>;
  /** Grava se `baseRev` é o `rev` atual; senão devolve o estado atual sem mexer. */
  write(email: string, data: AccountData, baseRev: number): Promise<{ ok: boolean; account: AccountResponse }>;
}

/** O nome do documento de uma conta. */
export async function accountDocName(email: string): Promise<string> {
  return `account-${(await sha256Hex(email)).slice(0, 32)}`;
}

/** Um documento por conta; o nome do arquivo sai do hash do e-mail (o endereço não vira nome de arquivo). */
export function createAccountService(store: DocStore, now: () => number = Date.now): AccountService {
  // ler, conferir o rev e gravar é uma coisa só: um de cada vez
  let chain: Promise<unknown> = Promise.resolve();

  async function read(email: string): Promise<AccountRecord> {
    const doc = (await store.read(await accountDocName(email))) as Partial<AccountRecord> | undefined;
    if (!doc || doc.email !== email || !Number.isInteger(doc.rev)) {
      return { email, rev: 0, updatedAt: null, journeys: [], places: [], theme: null };
    }
    return {
      email,
      rev: doc.rev as number,
      updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : null,
      journeys: Array.isArray(doc.journeys) ? doc.journeys : [],
      places: Array.isArray(doc.places) ? doc.places : [],
      theme: doc.theme ?? null,
    };
  }

  return {
    read,
    write(email, data, baseRev) {
      const run = async () => {
        const current = await read(email);
        if (current.rev !== baseRev) return { ok: false, account: current };
        const next: AccountRecord = {
          email,
          rev: current.rev + 1,
          updatedAt: new Date(now()).toISOString(),
          journeys: data.journeys,
          places: data.places,
          theme: data.theme,
        };
        // um número como 1e20 cresce ao ser escrito: o teto vale também para o que vai ao disco
        if (new TextEncoder().encode(JSON.stringify(next)).byteLength > ACCOUNT_BODY_LIMIT) throw new AccountTooLargeError();
        await store.write(await accountDocName(email), next);
        return { ok: true, account: next };
      };
      const result = chain.then(run, run);
      chain = result.catch(() => undefined);
      return result;
    },
  };
}

/** Registre DEPOIS da guarda de sessão (`registerAuth`): as rotas leem o e-mail que ela põe no contexto. */
export function registerAccountRoutes(app: Hono, accounts: AccountService): void {
  app.get("/api/account", async (c) => c.json<AccountResponse>(await accounts.read(c.get("accountEmail"))));

  app.put("/api/account", async (c) => {
    let body: unknown;
    try {
      // o tamanho já foi conferido antes de ler (body-limit.ts, em createApp): passou de 128 KB, é 413
      body = JSON.parse(await c.req.text());
    } catch {
      return c.json<AccountErrorResponse>({ error: "O corpo do pedido não é um JSON válido." }, 400);
    }
    const parsed = parseAccountPut(body);
    if (!parsed.ok) return c.json<AccountErrorResponse>({ error: parsed.error }, 400);
    const { baseRev, ...data } = parsed.value;
    let result: Awaited<ReturnType<AccountService["write"]>>;
    try {
      result = await accounts.write(c.get("accountEmail"), data, baseRev);
    } catch (error) {
      if (error instanceof AccountTooLargeError) {
        return c.json<AccountErrorResponse>({ error: "Os dados da conta passaram do tamanho permitido." }, 413);
      }
      if (!(error instanceof StorageFullError)) throw error;
      return c.json<AccountErrorResponse>(
        { error: "Não há espaço para guardar mais dados agora. O que já estava guardado continua lá." },
        507,
      );
    }
    if (!result.ok) {
      return c.json<AccountConflictResponse>(
        { error: "Outro aparelho gravou antes. Junte com o estado atual e tente de novo.", account: result.account },
        409,
      );
    }
    return c.json<AccountResponse>(result.account);
  });
}
