/*
  Os dados da conta (trajetos, lugares guardados, tema) entre o aparelho e o servidor.

  - A verdade é o servidor (`/api/account`). O localStorage é a cópia de trabalho: as telas leem e
    gravam nele como sempre, e é ele que aparece quando não há rede.
  - `busu:conta` diz de quem é a cópia, em que `rev` do servidor ela se baseia e se há mudança
    local ainda não enviada (`dirty`).
  - Primeiro login neste aparelho (não há `busu:conta`): o que existe no localStorage SOBE para a
    conta, juntado com o que ela já tem, sem duplicar. O local só é reescrito depois de o servidor
    confirmar a gravação.
  - Toda mudança local marca `dirty` e dispara um envio (com pequena espera). Se o servidor mudou
    por outro aparelho no meio tempo (`rev` diferente, ou 409), junta-se em vez de sobrescrever.
*/
import { RECENT_KEY } from "../journeys/explore.ts";
import { fold } from "../journeys/draft.ts";
import { isSavedJourney, JOURNEYS_KEY, readJourneys, type SavedJourney, saveJourneys } from "../journeys/saved.ts";
import { onLocalChange } from "../lib/local-changes.ts";
import { createStore } from "../lib/store.ts";
import { readSavedPlaces, replaceSavedPlaces, SAVED_PLACES_KEY, type SavedPlace } from "../places/saved-places.ts";
import { authCall, reportStatus } from "../auth/session.ts";
import { applyRemoteTheme, hasStoredTheme, isThemeChoice, readTheme, type ThemeChoice } from "../theme/theme.ts";

export const ACCOUNT_META_KEY = "busu:conta";
const LAST_RESULT_PREFIX = "busu:ultimo:";
export const PUSH_DELAY_MS = 1_000;
/** Ao voltar para o app depois deste tempo, confere se outro aparelho mudou algo. */
export const REFRESH_AFTER_MS = 60_000;

export interface AccountData {
  journeys: SavedJourney[];
  places: SavedPlace[];
  /** `null`: nenhum tema escolhido. */
  theme: ThemeChoice | null;
}

interface AccountMeta {
  email: string;
  rev: number;
  dirty: boolean;
}

interface AccountResponse extends AccountData {
  email: string;
  rev: number;
}

/** Sobe 1 quando os trajetos do aparelho foram trocados pelos da conta: a casca remonta as telas. */
export const accountEpoch = createStore(0);

export function readAccountMeta(): AccountMeta | null {
  try {
    const m = JSON.parse(localStorage.getItem(ACCOUNT_META_KEY) ?? "null") as Partial<AccountMeta> | null;
    if (!m || typeof m.email !== "string" || typeof m.rev !== "number") return null;
    return { email: m.email, rev: m.rev, dirty: m.dirty === true };
  } catch {
    return null;
  }
}

function writeMeta(meta: AccountMeta): void {
  try {
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify(meta));
  } catch {
    // sem armazenamento: a próxima abertura sincroniza como se fosse a primeira
  }
}

export function readLocalAccount(): AccountData {
  return { journeys: readJourneys(), places: readSavedPlaces(), theme: hasStoredTheme() ? readTheme() : null };
}

/** Grava no aparelho o estado combinado, sem disparar novo envio. Devolve se os trajetos mudaram. */
function writeLocalAccount(data: AccountData): boolean {
  const journeysChanged = JSON.stringify(readJourneys()) !== JSON.stringify(data.journeys);
  if (journeysChanged) saveJourneys(data.journeys, localStorage);
  if (JSON.stringify(readSavedPlaces()) !== JSON.stringify(data.places)) replaceSavedPlaces(data.places);
  if (data.theme !== null && !(hasStoredTheme() && readTheme() === data.theme)) applyRemoteTheme(data.theme);
  return journeysChanged;
}

const journeyKey = (j: SavedJourney) =>
  [fold(j.nickname), j.origin.lat, j.origin.lng, j.destination.lat, j.destination.lng].join("|");

/**
 * Junta sem duplicar. O que já está na conta vem primeiro e vence no empate:
 * trajeto igual é o de mesmo `id`, ou de mesmo apelido entre os mesmos dois lugares;
 * lugar guardado igual é o de mesmo nome (sem acento e sem caixa).
 */
export function mergeAccount(server: AccountData, local: AccountData): AccountData {
  const ids = new Set(server.journeys.map((j) => j.id));
  const keys = new Set(server.journeys.map(journeyKey));
  const journeys = [...server.journeys];
  for (const j of local.journeys) {
    if (ids.has(j.id) || keys.has(journeyKey(j))) continue;
    ids.add(j.id);
    keys.add(journeyKey(j));
    journeys.push(j);
  }
  const names = new Set(server.places.map((p) => fold(p.name)));
  const places = [...server.places];
  for (const p of local.places) {
    if (names.has(fold(p.name))) continue;
    names.add(fold(p.name));
    places.push(p);
  }
  return { journeys, places, theme: server.theme ?? local.theme };
}

function cleanResponse(v: unknown): (AccountData & { rev: number }) | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Partial<AccountResponse>;
  if (typeof r.rev !== "number" || !Array.isArray(r.journeys) || !Array.isArray(r.places)) return null;
  return {
    rev: r.rev,
    journeys: r.journeys.filter(isSavedJourney),
    places: r.places
      .filter((p) => typeof p === "object" && p !== null && typeof p.name === "string" && Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({ name: p.name, lat: p.lat, lng: p.lng })),
    theme: isThemeChoice(r.theme) ? r.theme : null,
  };
}

const same = (a: AccountData, b: AccountData) =>
  JSON.stringify([a.journeys, a.places, a.theme]) === JSON.stringify([b.journeys, b.places, b.theme]);

/** Apaga do aparelho o que é de uma conta (o tema fica: é do aparelho também). */
export function clearLocalAccount(): void {
  try {
    const doomed = [JOURNEYS_KEY, SAVED_PLACES_KEY, RECENT_KEY, ACCOUNT_META_KEY];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(LAST_RESULT_PREFIX)) doomed.push(k);
    }
    for (const k of doomed) localStorage.removeItem(k);
  } catch {
    // sem armazenamento: nada a apagar
  }
  replaceSavedPlaces([]);
}

export type SyncOutcome = { ok: true } | { ok: false; reason: "network" | "unauthorized" | "server"; status?: number };

function failed(res: { reason: string; status?: number }): SyncOutcome {
  reportStatus(res.status);
  if (res.reason === "network") return { ok: false, reason: "network" };
  return {
    ok: false,
    reason: res.status === 401 ? "unauthorized" : "server",
    ...(res.status !== undefined && res.status !== 401 ? { status: res.status } : {}),
  };
}

async function syncOnce(email: string): Promise<SyncOutcome> {
  const got = await authCall<unknown>("GET", "/api/account");
  if (!got.ok) {
    return failed(got);
  }
  let server = cleanResponse(got.data);
  if (!server) return { ok: false, reason: "server" };

  const meta = readAccountMeta();
  const local = readLocalAccount();
  const before = JSON.stringify(local);
  const otherOwner = meta !== null && meta.email !== email;

  let target: AccountData;
  if (otherOwner || (meta !== null && !meta.dirty)) target = server; // a conta manda
  else if (meta !== null && meta.rev === server.rev) target = local; // só este aparelho mexeu desde a última vez
  else target = mergeAccount(server, local); // primeiro login neste aparelho, ou os dois lados mexeram

  let rev = server.rev;
  for (let attempt = 0; !same(target, server); attempt++) {
    const put = await authCall<unknown>("PUT", "/api/account", { ...target, baseRev: server.rev });
    if (put.ok) {
      rev = cleanResponse(put.data)?.rev ?? server.rev + 1;
      break;
    }
    // 409: outro aparelho gravou no meio. Lê de novo, junta e tenta mais uma vez.
    if (put.status !== 409 || attempt >= 1) return failed(put);
    const fresh = await authCall<unknown>("GET", "/api/account");
    const freshServer = fresh.ok ? cleanResponse(fresh.data) : null;
    if (!freshServer) return { ok: false, reason: fresh.ok || fresh.reason !== "network" ? "server" : "network" };
    server = freshServer;
    target = mergeAccount(server, target);
    rev = server.rev;
  }

  // a pessoa mexeu enquanto o pedido ia e voltava: não escreve por cima; a próxima rodada leva
  if (JSON.stringify(readLocalAccount()) !== before) {
    writeMeta({ email, rev, dirty: true });
    schedulePush();
    return { ok: true };
  }
  if (otherOwner) clearLocalAccount();
  const journeysChanged = writeLocalAccount(target);
  writeMeta({ email, rev, dirty: false });
  if (journeysChanged) accountEpoch.set(accountEpoch.get() + 1);
  return { ok: true };
}

let current: { email: string } | null = null;
let chain: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastOkAt = 0;
let lastFailed = false;

/** Sincroniza agora (uma rodada por vez). */
export function syncAccount(email: string): Promise<SyncOutcome> {
  const run = async () => {
    const outcome = await syncOnce(email);
    lastFailed = !outcome.ok;
    if (outcome.ok) lastOkAt = Date.now();
    return outcome;
  };
  const result = chain.then(run, run);
  chain = result.catch(() => undefined);
  return result;
}

function schedulePush(): void {
  if (!current) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (current) void syncAccount(current.email);
  }, PUSH_DELAY_MS);
}

function markDirty(): void {
  if (!current) return;
  const meta = readAccountMeta();
  if (meta && meta.email === current.email && !meta.dirty) writeMeta({ ...meta, dirty: true });
}

/** Há mudança deste aparelho que o servidor ainda não confirmou? */
export function hasPendingChanges(): boolean {
  return timer !== null || readAccountMeta()?.dirty === true;
}

/** Envia o que estiver pendente, sem esperar o intervalo. */
export async function flushAccount(): Promise<SyncOutcome> {
  if (!current) return { ok: true };
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  return syncAccount(current.email);
}

let stopCurrent: (() => void) | null = null;

/** Desliga o envio automático (ao sair). */
export function stopAccountSync(): void {
  stopCurrent?.();
}

/**
 * Liga o envio automático para a conta: a cada mudança local, ao voltar a rede e ao voltar para o app.
 * Ligar de novo troca a conta (só há uma por vez). Devolve a função que desliga.
 */
export function startAccountSync(email: string): () => void {
  stopCurrent?.();
  current = { email };
  const offLocal = onLocalChange(() => {
    markDirty();
    schedulePush();
  });
  const onOnline = () => {
    if (lastFailed || hasPendingChanges()) void syncAccount(email);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible" && (lastFailed || Date.now() - lastOkAt >= REFRESH_AFTER_MS)) void syncAccount(email);
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  const stop = () => {
    if (stopCurrent !== stop) return; // já foi desligado, ou outra conta tomou o lugar
    stopCurrent = null;
    offLocal();
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    if (timer) clearTimeout(timer);
    timer = null;
    current = null;
  };
  stopCurrent = stop;
  return stop;
}
