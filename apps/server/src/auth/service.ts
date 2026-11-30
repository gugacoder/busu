/**
 * Login por e-mail com código, e as sessões.
 * - o código (6 dígitos) vale só no navegador que o pediu: cada pedido gera um desafio aleatório, que
 *   vai num cookie. Pedidos e erros de outra pessoa não mexem no código de ninguém, e não há bloqueio
 *   por e-mail;
 * - nem o código nem o desafio são guardados: só os hashes, em memória, por 10 minutos e 3 tentativas;
 * - os envios têm cota por rede, por rede + caixa, por caixa e no total (hora e dia);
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
};

export interface AuthServiceOptions {
  store: DocStore;
  /** `null`: envio de e-mail não configurado; o pedido de código responde "indisponível". */
  mailer: Mailer | null;
  /** Quem pode entrar (já em minúsculas). Vazia ou ausente: qualquer e-mail. */
  allowedEmails?: readonly string[];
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
  /** O total de envios acabou (só com cadastro aberto; com lista, a resposta é `ok`). */
  | { ok: false; reason: "exhausted" }
  | { ok: false; reason: "limited"; retryAfterS: number };

export type VerifyResult =
  | { ok: true; email: string; token: string; expiresInMs: number }
  | { ok: false; reason: "invalid" }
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
  /** Espera as gravações pendentes (testes e desligamento). */
  flush(): Promise<void>;
}

/** "a@example.com, B@example.com" → ["a@example.com", "b@example.com"]. */
export function parseAllowedEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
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
}

export const SESSIONS_DOC = "sessions";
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

export function createAuthService(options: AuthServiceOptions): AuthService {
  const now = options.now ?? Date.now;
  const log = options.log ?? console.warn;
  const limits = { ...DEFAULT_AUTH_LIMITS, ...options.limits };
  const sessionTtlMs = options.sessionTtlMs && options.sessionTtlMs > 0 ? options.sessionTtlMs : DEFAULT_SESSION_TTL_MS;
  const sessionMaxMs = options.sessionMaxMs && options.sessionMaxMs > 0 ? options.sessionMaxMs : DEFAULT_SESSION_MAX_MS;
  /** A validade nova de uma sessão usada em `t`: deslizante, mas nunca além do teto desde a criação. */
  const expiryFor = (createdAt: number, t: number) => Math.min(t + sessionTtlMs, createdAt + sessionMaxMs);
  const allowed = new Set((options.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const isAllowed = (email: string) => allowed.size === 0 || allowed.has(email);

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
  let writing: Promise<void> = Promise.resolve();

  function load(): Promise<void> {
    loaded ??= (async () => {
      const doc = (await options.store.read(SESSIONS_DOC)) as { sessions?: Record<string, SessionRecord> } | undefined;
      const t = now();
      for (const [id, s] of Object.entries(doc?.sessions ?? {})) {
        if (
          s &&
          typeof s.email === "string" &&
          typeof s.expiresAt === "number" &&
          typeof s.createdAt === "number" &&
          s.expiresAt > t &&
          s.createdAt + sessionMaxMs > t
        ) {
          sessions.set(id, s);
          persistedAt.set(id, s.lastUsedAt);
        }
      }
    })();
    return loaded;
  }

  function persist(): Promise<void> {
    const t = now();
    for (const [id, s] of sessions) {
      if (s.expiresAt <= t || s.createdAt + sessionMaxMs <= t) {
        sessions.delete(id);
        persistedAt.delete(id);
      } else persistedAt.set(id, s.lastUsedAt);
    }
    const snapshot = { version: 1, sessions: Object.fromEntries(sessions) };
    writing = writing
      .then(() => options.store.write(SESSIONS_DOC, snapshot))
      .catch((error: unknown) => log(`sessões: não consegui gravar (${error instanceof Error ? error.message : String(error)})`));
    return writing;
  }

  return {
    sessionTtlMs,

    async requestCode(email, ip, previous) {
      // o mesmo para qualquer e-mail, antes de olhar a lista: a resposta não diz quem pode entrar
      if (!options.mailer) return { ok: false, reason: "unavailable" };
      const { net, wide } = networkKeys(ip);
      const tooMany = requestsByNet.hit(net, limits.requestsPerNet);
      if (tooMany) return { ok: false, reason: "limited", retryAfterS: tooMany };

      // tudo o que precisa de `await` vem antes; e é feito igual para quem está e quem não está na lista
      const mailbox = mailboxKey(email);
      const code = randomCode();
      const challenge = randomToken();
      const [id, hash, previousId] = await Promise.all([
        sha256Hex(challenge),
        codeHash(challenge, email, code),
        sha256Hex(cleanChallenge(previous)),
      ]);

      // daqui em diante, conferir e gastar sem `await` no meio: pedidos em paralelo não passam dos limites
      const t = now();
      const open = allowed.size === 0;
      if (open && !totalHasRoom(t)) return { ok: false, reason: "exhausted" };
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
      if (wait > 0) return { ok: false, reason: "limited", retryAfterS: wait };
      for (const [q, key] of spend) q.take(key);

      // reenvio neste navegador para o mesmo e-mail: só o código dele deixa de valer
      if (pending.get(previousId)?.email === email) pending.delete(previousId);
      // Com lista: quem está fora dela (ou quando o total acabou) recebe um desafio igual que não abre nada.
      // Ele não é guardado: um desafio sem entrada responde o mesmo que um código errado.
      if (open || (isAllowed(email) && totalHasRoom(t))) {
        for (const total of totals) total.take();
        pending.set(id, { email, hash, expiresAt: t + CODE_TTL_MS, attempts: 0 });
        // sem esperar o envio: o tempo de resposta também não diz se o e-mail está na lista
        void options.mailer.sendLoginCode(email, code).catch((error: unknown) => {
          log(`e-mail de login: falhou para ${maskEmail(email)} (${error instanceof Error ? error.message : String(error)})`);
        });
      }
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
      const token = randomToken();
      const expiresAt = expiryFor(t, t);
      sessions.set(await sha256Hex(token), { email, createdAt: t, lastUsedAt: t, expiresAt });
      await persist();
      return { ok: true, email, token, expiresInMs: expiresAt - t };
    },

    async authenticate(token) {
      if (!token || token.length > 200) return null;
      await load();
      const id = await sha256Hex(token);
      const session = sessions.get(id);
      if (!session) return null;
      const t = now();
      if (session.expiresAt <= t || session.createdAt + sessionMaxMs <= t) {
        sessions.delete(id);
        persistedAt.delete(id);
        void persist();
        return null;
      }
      session.lastUsedAt = t;
      session.expiresAt = expiryFor(session.createdAt, t);
      const renewed = t - (persistedAt.get(id) ?? 0) >= PERSIST_EVERY_MS;
      if (renewed) void persist();
      return { email: session.email, renewed, expiresInMs: session.expiresAt - t };
    },

    async logout(token) {
      if (!token) return;
      await load();
      const id = await sha256Hex(token);
      if (sessions.delete(id)) {
        persistedAt.delete(id);
        await persist();
      }
    },

    async flush() {
      await writing;
    },
  };
}
