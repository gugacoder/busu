/**
 * Login por e-mail com código, e as sessões.
 * - o código (6 dígitos) vale só no navegador que o pediu: cada pedido gera um desafio aleatório, que
 *   vai num cookie. Pedidos e erros de outra pessoa não mexem no código de ninguém, e não há bloqueio
 *   por e-mail;
 * - nem o código nem o desafio são guardados: só os hashes, em memória, por 10 minutos e 3 tentativas;
 * - os envios têm cota por rede, por rede + caixa, por caixa e no total (hora e dia); os operators têm uma
 *   reserva pequena além delas, que não aparece em nenhuma resposta;
 * - pedir código é igual para todos: quem tem acesso só é decidido depois do código certo (`admit`);
 * - a sessão é um token aleatório; no servidor fica só o hash dele, num documento durável;
 * - cada uso da sessão empurra a validade para a frente (renovação deslizante), mas nunca além do
 *   teto absoluto contado da criação (1 ano por padrão).
 * Sem nada de Node: quem guarda em disco é o DocStore que vem de fora.
 */

import type { Mailer } from "../mail/mailer.ts";
import { maskEmail } from "../mail/mailer.ts";
import { networkKeys } from "../network-key.ts";
import { createQuota, type Quota } from "../quota.ts";
import { constantTimeEqual, randomCode, randomToken, sha256Hex } from "./crypto.ts";
import { mailboxKey } from "./email.ts";
import type { DocStore } from "./store.ts";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 3;
export const DEFAULT_SESSION_TTL_MS = 60 * 24 * 60 * 60_000;
/** Teto absoluto da sessão, contado da criação, mesmo em uso. */
export const DEFAULT_SESSION_MAX_MS = 365 * 24 * 60 * 60_000;
/** Quanto esperar entre dois envios para a mesma caixa, a partir da mesma rede. */
export const RESEND_WAIT_MS = 60_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "Rede" é o IPv4 ou a rede IPv6 /64; "rede larga", a IPv6 /48; "caixa", a chave de `mailboxKey`. */
export interface AuthLimits {
  /** Janela de `requestsPerNet` e `verifiesPerNet`. */
  windowMs: number;
  /** Pedidos de código por rede na janela, contando os recusados. */
  requestsPerNet: number;
  /** Tentativas de código por rede na janela (além das 3 por código). */
  verifiesPerNet: number;
  /** Envios por rede. */
  netPerHour: number;
  netPerDay: number;
  /** Envios por rede larga (só IPv6), somando as redes dela. */
  widePerHour: number;
  widePerDay: number;
  /** Envios por rede + caixa (além de 1 por minuto). */
  netMailboxPer15Min: number;
  netMailboxPerDay: number;
  /** Envios por caixa, somando todas as redes. */
  mailboxPerDay: number;
  /** Envios no total. */
  codesPerHour: number;
  codesPerDay: number;
  /**
   * A reserva de cada operator, usada só quando algum limite de pedido ou de envio acima recusaria: por hora
   * e por dia, somando todas as redes, e por hora a partir da mesma rede. Não gasta as cotas comuns.
   */
  reservePerHour: number;
  reservePerDay: number;
  reservePerNetPerHour: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  windowMs: 15 * MINUTE_MS,
  requestsPerNet: 10,
  verifiesPerNet: 30,
  netPerHour: 6,
  netPerDay: 20,
  widePerHour: 12,
  widePerDay: 40,
  netMailboxPer15Min: 3,
  netMailboxPerDay: 5,
  mailboxPerDay: 10,
  codesPerHour: 30,
  codesPerDay: 500,
  reservePerHour: 2,
  reservePerDay: 6,
  reservePerNetPerHour: 1,
};

export interface AuthServiceOptions {
  store: DocStore;
  /** `null`: envio de e-mail não configurado; o pedido de código responde "indisponível". */
  mailer: Pick<Mailer, "sendLoginCode"> | null;
  /** Chamada depois do código certo, antes de criar a sessão. `false`: a fila de acesso está cheia. */
  admit?: (email: string) => Promise<boolean>;
  /** Quem tem a reserva de códigos. Consultada igual para todo e-mail; a resposta nunca diz o resultado. */
  isOperator?: (email: string) => Promise<boolean>;
  sessionTtlMs?: number;
  /** Teto absoluto da sessão desde a criação (padrão 1 ano). */
  sessionMaxMs?: number;
  limits?: Partial<AuthLimits>;
  now?: () => number;
  log?: (line: string) => void;
}

export type RequestCodeResult =
  /** `challenge`: vai para o cookie do navegador que pediu; sem ele o código não vale. */
  | { ok: true; challenge: string }
  /** Envio de e-mail não configurado. */
  | { ok: false; reason: "unavailable" }
  /**
   * O total de envios acabou, ou uma cota. `challenge` vem sempre: o que o navegador já tinha (um código que
   * chegou continua valendo) ou um novo. É ele que deixa a reserva dos operators valer sem aparecer na resposta.
   */
  | { ok: false; reason: "exhausted"; challenge: string }
  | { ok: false; reason: "limited"; retryAfterS: number; challenge: string };

export type VerifyResult =
  | { ok: true; email: string; token: string; expiresInMs: number }
  | { ok: false; reason: "invalid" }
  /** O código estava certo, mas a pessoa não tem acesso e a fila está cheia: nenhuma sessão é criada. */
  | { ok: false; reason: "queue_full" }
  | { ok: false; reason: "limited"; retryAfterS: number };

export interface SessionInfo {
  email: string;
  /** A validade foi gravada de novo agora: bom momento para reemitir o cookie. */
  renewed: boolean;
  /** Quanto falta para a sessão vencer se não for usada de novo (já limitado pelo teto absoluto). */
  expiresInMs: number;
}

export interface AuthService {
  readonly sessionTtlMs: number;
  /** `challenge`: o do cookie deste navegador, se houver; um reenvio para o mesmo e-mail o substitui. */
  requestCode(email: string, ip: string, challenge?: string): Promise<RequestCodeResult>;
  verifyCode(email: string, code: string, ip: string, challenge?: string): Promise<VerifyResult>;
  /** Quem é o dono do token, se a sessão vale. Cada chamada estende a validade. */
  authenticate(token: string | undefined): Promise<SessionInfo | null>;
  logout(token: string | undefined): Promise<void>;
  /**
   * Encerra todas as sessões de uma conta, inclusive a atual. Lança se não conseguiu gravar. `lostAccess`:
   * elas deixam uma marca, para `lostAccessOf` reconhecer o aparelho depois.
   */
  endSessions(email: string, options?: { lostAccess?: boolean }): Promise<void>;
  /** De quem era esta sessão, se ela foi encerrada com a marca de perda de acesso. */
  lostAccessOf(token: string | undefined): Promise<string | null>;
  /** Espera as gravações pendentes (testes e desligamento). */
  flush(): Promise<void>;
}

interface PendingCode {
  email: string;
  /** Hash do código, ligado ao desafio e ao e-mail. */
  hash: string;
  expiresAt: number;
  attempts: number;
}

interface SessionRecord {
  email: string;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
  /** Encerrada porque a pessoa perdeu o acesso: não vale mais, só serve para avisar o aparelho. */
  lostAccess?: true;
}

export const SESSIONS_DOC = "sessions";
/** Por conta; a menos usada sai. */
export const MAX_SESSIONS_PER_ACCOUNT = 10;
/** A validade em disco só é regravada depois deste tempo desde a última gravação (em memória vale sempre). */
const PERSIST_EVERY_MS = 60 * 60_000;
const MAX_TRACKED = 10_000;

/** Contador de janela fixa por chave, com teto de chaves (como rate-limit.ts). */
function createWindowCounter(windowMs: number, now: () => number) {
  const hits = new Map<string, { start: number; count: number }>();
  return {
    /** Conta mais um e devolve 0 se pode, ou em quantos segundos a janela renova. */
    hit(key: string, limit: number): number {
      const t = now();
      let entry = hits.get(key);
      if (!entry || t - entry.start >= windowMs) {
        if (hits.size >= MAX_TRACKED) {
          for (const [k, e] of hits) if (t - e.start >= windowMs) hits.delete(k);
          if (hits.size >= MAX_TRACKED) hits.delete(hits.keys().next().value as string);
        }
        entry = { start: t, count: 0 };
        hits.set(key, entry);
      }
      entry.count += 1;
      return entry.count > limit ? Math.max(1, Math.ceil((entry.start + windowMs - t) / 1000)) : 0;
    },
  };
}

/** O total de envios numa janela fixa, com uma linha no registro quando acaba e outra com o saldo. */
function createTotal(unit: string, limit: number, windowMs: number, log: (line: string) => void) {
  let start = Number.NEGATIVE_INFINITY;
  let sent = 0;
  let refused = 0;
  return {
    hasRoom(t: number): boolean {
      if (t - start >= windowMs) {
        if (refused > 0) log(`login: ${refused} pedido(s) de código ficaram sem envio na última janela (teto de ${limit} por ${unit})`);
        start = t;
        sent = 0;
        refused = 0;
      }
      return sent < limit;
    },
    take(): void {
      sent += 1;
    },
    refuse(t: number): void {
      refused += 1;
      if (refused > 1) return;
      const minutes = Math.max(1, Math.ceil((start + windowMs - t) / MINUTE_MS));
      log(`login: teto de ${limit} códigos por ${unit} atingido; nenhum código sai até a janela virar (em ${minutes} min)`);
    },
  };
}

const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
/** O desafio como veio do cookie, ou "" se não tem o formato de um (e então não corresponde a nada). */
const cleanChallenge = (value: string | undefined) => (value !== undefined && CHALLENGE_RE.test(value) ? value : "");

function isSession(v: unknown): v is SessionRecord {
  const s = v as Partial<SessionRecord> | null;
  return (
    typeof s === "object" &&
    s !== null &&
    typeof s.email === "string" &&
    typeof s.createdAt === "number" &&
    typeof s.lastUsedAt === "number" &&
    typeof s.expiresAt === "number"
  );
}

/** As sessões guardadas, ou um erro se o arquivo está estragado (nunca "nenhuma" por engano). */
async function readSessions(store: DocStore): Promise<[string, SessionRecord][]> {
  const doc = await store.readStrict(SESSIONS_DOC);
  if (doc === undefined) return [];
  const stored = (doc as { sessions?: unknown } | null)?.sessions;
  const all = typeof stored === "object" && stored !== null ? Object.entries(stored) : null;
  if (!all?.every((entry): entry is [string, SessionRecord] => isSession(entry[1]))) {
    throw new Error("o arquivo de sessões (sessions.json) está fora do formato");
  }
  return all;
}

/** De quem são as sessões que ainda valem, da mais antiga à mais nova (para a primeira fila de acesso). */
export async function sessionEmails(store: DocStore, now: number, sessionMaxMs = DEFAULT_SESSION_MAX_MS): Promise<string[]> {
  const valid = (await readSessions(store)).filter(([, s]) => s.expiresAt > now && s.createdAt + sessionMaxMs > now);
  return [...new Set(valid.sort(([, a], [, b]) => a.createdAt - b.createdAt).map(([, s]) => s.email))];
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  const now = options.now ?? Date.now;
  const log = options.log ?? console.warn;
  const limits = { ...DEFAULT_AUTH_LIMITS, ...options.limits };
  const sessionTtlMs = options.sessionTtlMs && options.sessionTtlMs > 0 ? options.sessionTtlMs : DEFAULT_SESSION_TTL_MS;
  const sessionMaxMs = options.sessionMaxMs && options.sessionMaxMs > 0 ? options.sessionMaxMs : DEFAULT_SESSION_MAX_MS;
  /** A validade nova de uma sessão usada em `t`: deslizante, mas nunca além do teto desde a criação. */
  const expiryFor = (createdAt: number, t: number) => Math.min(t + sessionTtlMs, createdAt + sessionMaxMs);

  /** Códigos à espera, por sha256(desafio). A ordem do Map é a ordem de vencimento. */
  const pending = new Map<string, PendingCode>();
  const requestsByNet = createWindowCounter(limits.windowMs, now);
  const verifiesByNet = createWindowCounter(limits.windowMs, now);
  const quota = (limit: number, windowMs: number) => createQuota({ limit, windowMs, now });
  const byNet = [quota(limits.netPerHour, HOUR_MS), quota(limits.netPerDay, DAY_MS)];
  const byWide = [quota(limits.widePerHour, HOUR_MS), quota(limits.widePerDay, DAY_MS)];
  const byNetMailbox = [
    quota(1, RESEND_WAIT_MS),
    quota(limits.netMailboxPer15Min, 15 * MINUTE_MS),
    quota(limits.netMailboxPerDay, DAY_MS),
  ];
  const byMailbox = [quota(limits.mailboxPerDay, DAY_MS)];
  const totals = [
    createTotal("hora", limits.codesPerHour, HOUR_MS, log),
    createTotal("dia", limits.codesPerDay, DAY_MS, log),
  ];

  /** Ainda cabe um envio nos dois totais? Se não, anota a recusa no registro (uma linha por janela). */
  function totalHasRoom(t: number): boolean {
    const full = totals.filter((total) => !total.hasRoom(t));
    for (const total of full) total.refuse(t);
    return full.length === 0;
  }

  const codeHash = (challenge: string, email: string, code: string) => sha256Hex(`busu-code:${challenge}:${email}:${code}`);

  /* ---------- sessões: em memória, espelhadas num documento ---------- */

  const sessions = new Map<string, SessionRecord>();
  const persistedAt = new Map<string, number>();
  let loaded: Promise<void> | null = null;
  /** A última gravação pedida, e a que ainda não começou (quem chega depois pega carona nela). */
  let writing: Promise<void> = Promise.resolve();
  let queued: Promise<void> | null = null;

  function load(): Promise<void> {
    loaded ??= (async () => {
      const stored = await readSessions(options.store);
      const t = now();
      for (const [id, s] of stored) {
        if (s.expiresAt > t && s.createdAt + sessionMaxMs > t) {
          sessions.set(id, s);
          persistedAt.set(id, s.lastUsedAt);
        }
      }
    })();
    return loaded;
  }

  async function writeSessions(): Promise<void> {
    queued = null; // daqui em diante, uma mudança nova precisa de outra gravação
    const t = now();
    for (const [id, s] of sessions) {
      if (s.expiresAt <= t || s.createdAt + sessionMaxMs <= t) {
        sessions.delete(id);
        persistedAt.delete(id);
      } else persistedAt.set(id, s.lastUsedAt);
    }
    try {
      await options.store.write(SESSIONS_DOC, { version: 1, sessions: Object.fromEntries(sessions) });
    } catch (error) {
      log(`sessões: não consegui gravar (${error instanceof Error ? error.message : String(error)})`);
      throw error;
    }
  }

  /**
   * Grava as sessões. Só há uma gravação à espera por vez, e ela leva o estado do momento em que começa:
   * quem espera por ela sabe que a sua mudança foi junto. Rejeita se não gravou.
   */
  function persist(): Promise<void> {
    if (queued) return queued;
    queued = writing = writing.then(writeSessions, writeSessions);
    return queued;
  }
  /** Para o que não depende de ter gravado: a falha já foi para o registro. */
  const persistQuietly = () => persist().catch(() => undefined);

  const forgetSession = (id: string) => {
    sessions.delete(id);
    persistedAt.delete(id);
  };
  const sessionsOf = (email: string) => [...sessions].filter(([, s]) => s.email === email);

  /** Abre espaço para mais uma: saem as já encerradas e, depois, as menos usadas. */
  function makeRoom(email: string): void {
    const own = sessionsOf(email).sort(
      ([, a], [, b]) => Number(!a.lostAccess) - Number(!b.lostAccess) || a.lastUsedAt - b.lastUsedAt,
    );
    for (const [id] of own.slice(0, Math.max(0, own.length - MAX_SESSIONS_PER_ACCOUNT + 1))) forgetSession(id);
  }

  /* ---------- o envio, e a reserva de códigos dos operators ---------- */

  const reserveByOperator = [quota(limits.reservePerHour, HOUR_MS), quota(limits.reservePerDay, DAY_MS)];
  const reserveByNet = quota(limits.reservePerNetPerHour, HOUR_MS);

  function sendCode(id: string, email: string, hash: string, code: string, t: number): void {
    pending.delete(id); // volta para o fim: a ordem do Map é a de vencimento
    pending.set(id, { email, hash, expiresAt: t + CODE_TTL_MS, attempts: 0 });
    // sem esperar o envio: o tempo de resposta não diz nada
    void options.mailer!.sendLoginCode(email, code).catch((error: unknown) => {
      log(`e-mail de login: falhou para ${maskEmail(email)} (${error instanceof Error ? error.message : String(error)})`);
    });
  }

  return {
    sessionTtlMs,

    async requestCode(email, ip, previous) {
      if (!options.mailer) return { ok: false, reason: "unavailable" };
      const { net, wide } = networkKeys(ip);
      const tooMany = requestsByNet.hit(net, limits.requestsPerNet);

      // tudo o que precisa de `await` vem antes, e é feito igual para todos: com ou sem papel, aceito ou recusado
      const mailbox = mailboxKey(email);
      const code = randomCode();
      const challenge = randomToken();
      /** O desafio que fica no navegador numa recusa: o que ele já tem, ou o novo. */
      const kept = cleanChallenge(previous) || challenge;
      const [id, hash, previousId, keptId, keptHash, operator] = await Promise.all([
        sha256Hex(challenge),
        codeHash(challenge, email, code),
        sha256Hex(cleanChallenge(previous)),
        sha256Hex(kept),
        codeHash(kept, email, code),
        options.isOperator?.(email) ?? false,
      ]);

      // daqui em diante, conferir e gastar sem `await` no meio: pedidos em paralelo não passam dos limites
      const t = now();
      /**
       * A resposta da recusa é a mesma para todos. Para um operator, se este navegador não tem um código que
       * ainda vale, a reserva manda um, preso ao desafio que vai nessa resposta. Nada aqui mexe nas cotas
       * comuns, para não aparecer nas respostas seguintes.
       */
      const spendReserve = () => {
        if (!operator || (pending.get(keptId)?.expiresAt ?? 0) > t) return;
        const netKey = `${net} ${email}`;
        if (reserveByNet.wait(netKey) > 0 || reserveByOperator.some((q) => q.wait(email) > 0)) return;
        reserveByNet.take(netKey);
        for (const q of reserveByOperator) q.take(email);
        sendCode(keptId, email, keptHash, code, t);
      };
      if (tooMany) {
        spendReserve();
        return { ok: false, reason: "limited", retryAfterS: tooMany, challenge: kept };
      }
      if (!totalHasRoom(t)) {
        spendReserve();
        return { ok: false, reason: "exhausted", challenge: kept };
      }
      for (const [key, entry] of pending) {
        if (entry.expiresAt > t) break;
        pending.delete(key);
      }
      const oldest = pending.size >= MAX_TRACKED ? pending.values().next().value : undefined;
      const spend: [Quota, string][] = [
        ...byNet.map((q): [Quota, string] => [q, net]),
        ...(wide === null ? [] : byWide.map((q): [Quota, string] => [q, wide])),
        ...byNetMailbox.map((q): [Quota, string] => [q, `${net} ${mailbox}`]),
        ...byMailbox.map((q): [Quota, string] => [q, mailbox]),
      ];
      const wait = Math.max(oldest ? Math.ceil((oldest.expiresAt - t) / 1000) : 0, ...spend.map(([q, key]) => q.wait(key)));
      if (wait > 0) {
        spendReserve();
        return { ok: false, reason: "limited", retryAfterS: wait, challenge: kept };
      }
      for (const [q, key] of spend) q.take(key);
      for (const total of totals) total.take();

      // reenvio neste navegador para o mesmo e-mail: só o código dele deixa de valer
      if (pending.get(previousId)?.email === email) pending.delete(previousId);
      sendCode(id, email, hash, code, t);
      return { ok: true, challenge };
    },

    async verifyCode(email, code, ip, rawChallenge) {
      const tooMany = verifiesByNet.hit(networkKeys(ip).net, limits.verifiesPerNet);
      if (tooMany) return { ok: false, reason: "limited", retryAfterS: tooMany };
      const challenge = cleanChallenge(rawChallenge);
      // os hashes são calculados e comparados mesmo sem código à espera, para o tempo não variar
      const [id, given] = await Promise.all([sha256Hex(challenge), codeHash(challenge, email, code)]);

      // ler, conferir, contar e apagar sem `await` no meio: em paralelo, só 3 palpites e só 1 acerto
      const t = now();
      const entry = pending.get(id);
      const mine = entry !== undefined && entry.email === email; // outro e-mail não gasta tentativa
      const matches = constantTimeEqual(given, mine ? entry.hash : "0".repeat(64));
      if (!mine) return { ok: false, reason: "invalid" };
      const usable = entry.expiresAt > t;
      entry.attempts += 1;
      if (!usable || matches || entry.attempts >= MAX_CODE_ATTEMPTS) pending.delete(id);
      if (!usable || !matches) return { ok: false, reason: "invalid" };

      await load();
      // só agora, com o código certo, o servidor olha quem é a pessoa
      if (options.admit && !(await options.admit(email))) return { ok: false, reason: "queue_full" };
      const token = randomToken();
      const sessionId = await sha256Hex(token);
      const expiresAt = expiryFor(t, t);
      makeRoom(email);
      sessions.set(sessionId, { email, createdAt: t, lastUsedAt: t, expiresAt });
      await persistQuietly();
      return { ok: true, email, token, expiresInMs: expiresAt - t };
    },

    async authenticate(token) {
      if (!token || token.length > 200) return null;
      await load();
      const id = await sha256Hex(token);
      const session = sessions.get(id);
      if (!session || session.lostAccess) return null;
      const t = now();
      if (session.expiresAt <= t || session.createdAt + sessionMaxMs <= t) {
        forgetSession(id);
        void persistQuietly();
        return null;
      }
      session.lastUsedAt = t;
      session.expiresAt = expiryFor(session.createdAt, t);
      const renewed = t - (persistedAt.get(id) ?? 0) >= PERSIST_EVERY_MS;
      if (renewed) void persistQuietly();
      return { email: session.email, renewed, expiresInMs: session.expiresAt - t };
    },

    async logout(token) {
      if (!token) return;
      await load();
      const id = await sha256Hex(token);
      if (!sessions.has(id)) return;
      forgetSession(id);
      await persistQuietly();
    },

    async endSessions(email, { lostAccess = false } = {}) {
      await load();
      const live = sessionsOf(email).filter(([, s]) => !s.lostAccess);
      if (live.length === 0) return;
      for (const [id, session] of live) {
        if (lostAccess) sessions.set(id, { ...session, lostAccess: true });
        else forgetSession(id);
      }
      try {
        await persist();
      } catch (error) {
        // sem gravar, elas voltariam num reinício: melhor continuarem valendo e a pessoa ver que falhou.
        // Quem perdeu o acesso já está barrado pelo estado do acesso: ali a marca fica.
        if (!lostAccess) for (const [id, session] of live) sessions.set(id, session);
        throw error;
      }
    },

    async lostAccessOf(token) {
      if (!token || token.length > 200) return null;
      await load();
      const session = sessions.get(await sha256Hex(token));
      return session?.lostAccess ? session.email : null;
    },

    async flush() {
      await writing.catch(() => undefined);
    },
  };
}
