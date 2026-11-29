/**
 * Login por e-mail com código, e as sessões.
 * - o código (6 dígitos) nunca é guardado: só o hash, em memória, por 10 minutos e 5 tentativas;
 * - a sessão é um token aleatório; no servidor fica só o hash dele, num documento durável;
 * - cada uso da sessão empurra a validade para a frente (renovação deslizante).
 * Sem nada de Node: quem guarda em disco é o DocStore que vem de fora.
 */

import type { Mailer } from "../mail/mailer.ts";
import { maskEmail } from "../mail/mailer.ts";
import { constantTimeEqual, randomCode, randomToken, sha256Hex } from "./crypto.ts";
import type { DocStore } from "./store.ts";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;
export const DEFAULT_SESSION_TTL_MS = 60 * 24 * 60 * 60_000;
/** Quanto esperar entre dois pedidos de código para o mesmo e-mail. */
export const RESEND_WAIT_MS = 60_000;

export interface AuthLimits {
  /** Janela dos limites abaixo. */
  windowMs: number;
  /** Pedidos de código por e-mail na janela. */
  requestsPerEmail: number;
  /** Pedidos de código por IP na janela. */
  requestsPerIp: number;
  /** Tentativas de código por IP na janela (além das 5 por código). */
  verifiesPerIp: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  windowMs: 15 * 60_000,
  requestsPerEmail: 5,
  requestsPerIp: 10,
  verifiesPerIp: 30,
};

export interface AuthServiceOptions {
  store: DocStore;
  /** `null`: envio de e-mail não configurado; o pedido de código responde "indisponível". */
  mailer: Mailer | null;
  /** Quem pode entrar (já em minúsculas). Vazia ou ausente: qualquer e-mail. */
  allowedEmails?: readonly string[];
  sessionTtlMs?: number;
  limits?: Partial<AuthLimits>;
  now?: () => number;
  log?: (line: string) => void;
}

export type RequestCodeResult =
  | { ok: true }
  | { ok: false; reason: "unavailable" }
  | { ok: false; reason: "limited"; retryAfterS: number };

export type VerifyResult =
  | { ok: true; email: string; token: string }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "limited"; retryAfterS: number };

export interface SessionInfo {
  email: string;
  /** A validade foi gravada de novo agora: bom momento para reemitir o cookie. */
  renewed: boolean;
}

export interface AuthService {
  readonly sessionTtlMs: number;
  requestCode(email: string, ip: string): Promise<RequestCodeResult>;
  verifyCode(email: string, code: string, ip: string): Promise<VerifyResult>;
  /** Quem é o dono do token, se a sessão vale. Cada chamada estende a validade. */
  authenticate(token: string | undefined): Promise<SessionInfo | null>;
  logout(token: string | undefined): Promise<void>;
  /** Espera as gravações pendentes (testes e desligamento). */
  flush(): Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** O e-mail como o servidor o conhece (sem espaços, minúsculas), ou `null` se não parece um e-mail. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

/** "a@example.com, B@example.com" → ["a@example.com", "b@example.com"]. */
export function parseAllowedEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

interface PendingCode {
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

const SESSIONS_DOC = "sessions";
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

export function createAuthService(options: AuthServiceOptions): AuthService {
  const now = options.now ?? Date.now;
  const log = options.log ?? console.warn;
  const limits = { ...DEFAULT_AUTH_LIMITS, ...options.limits };
  const sessionTtlMs = options.sessionTtlMs && options.sessionTtlMs > 0 ? options.sessionTtlMs : DEFAULT_SESSION_TTL_MS;
  const allowed = new Set((options.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const isAllowed = (email: string) => allowed.size === 0 || allowed.has(email);

  const pending = new Map<string, PendingCode>();
  const lastRequestAt = new Map<string, number>();
  const requestsByEmail = createWindowCounter(limits.windowMs, now);
  const requestsByIp = createWindowCounter(limits.windowMs, now);
  const verifiesByIp = createWindowCounter(limits.windowMs, now);

  const codeHash = (email: string, code: string) => sha256Hex(`busu-code:${email}:${code}`);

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
        if (s && typeof s.email === "string" && typeof s.expiresAt === "number" && s.expiresAt > t) {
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
      if (s.expiresAt <= t) {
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

    async requestCode(email, ip) {
      // o mesmo para qualquer e-mail, antes de olhar a lista: a resposta não diz quem pode entrar
      if (!options.mailer) return { ok: false, reason: "unavailable" };
      const t = now();
      const byIp = requestsByIp.hit(ip, limits.requestsPerIp);
      if (byIp) return { ok: false, reason: "limited", retryAfterS: byIp };
      const last = lastRequestAt.get(email);
      if (last !== undefined && t - last < RESEND_WAIT_MS) {
        return { ok: false, reason: "limited", retryAfterS: Math.max(1, Math.ceil((last + RESEND_WAIT_MS - t) / 1000)) };
      }
      const byEmail = requestsByEmail.hit(email, limits.requestsPerEmail);
      if (byEmail) return { ok: false, reason: "limited", retryAfterS: byEmail };
      if (lastRequestAt.size >= MAX_TRACKED) {
        for (const [k, at] of lastRequestAt) if (t - at >= RESEND_WAIT_MS) lastRequestAt.delete(k);
      }
      lastRequestAt.set(email, t);

      if (isAllowed(email)) {
        const code = randomCode();
        if (pending.size >= MAX_TRACKED) {
          for (const [k, p] of pending) if (p.expiresAt <= t) pending.delete(k);
        }
        pending.set(email, { hash: await codeHash(email, code), expiresAt: t + CODE_TTL_MS, attempts: 0 });
        // sem esperar o envio: o tempo de resposta também não diz se o e-mail está na lista
        void options.mailer.sendLoginCode(email, code).catch((error: unknown) => {
          log(`e-mail de login: falhou para ${maskEmail(email)} (${error instanceof Error ? error.message : String(error)})`);
        });
      }
      return { ok: true };
    },

    async verifyCode(email, code, ip) {
      const byIp = verifiesByIp.hit(ip, limits.verifiesPerIp);
      if (byIp) return { ok: false, reason: "limited", retryAfterS: byIp };
      const t = now();
      const entry = pending.get(email);
      // o hash é calculado e comparado mesmo sem código pendente, para o tempo não variar
      const given = await codeHash(email, code);
      const usable = entry !== undefined && entry.expiresAt > t && entry.attempts < MAX_CODE_ATTEMPTS;
      if (entry) entry.attempts += 1;
      const matches = constantTimeEqual(given, entry?.hash ?? "0".repeat(64));
      if (entry && (!usable || entry.attempts >= MAX_CODE_ATTEMPTS || matches)) pending.delete(email);
      if (!usable || !matches) return { ok: false, reason: "invalid" };

      await load();
      const token = randomToken();
      sessions.set(await sha256Hex(token), { email, createdAt: t, lastUsedAt: t, expiresAt: t + sessionTtlMs });
      await persist();
      return { ok: true, email, token };
    },

    async authenticate(token) {
      if (!token || token.length > 200) return null;
      await load();
      const id = await sha256Hex(token);
      const session = sessions.get(id);
      if (!session) return null;
      const t = now();
      if (session.expiresAt <= t) {
        sessions.delete(id);
        persistedAt.delete(id);
        void persist();
        return null;
      }
      session.lastUsedAt = t;
      session.expiresAt = t + sessionTtlMs;
      const renewed = t - (persistedAt.get(id) ?? 0) >= PERSIST_EVERY_MS;
      if (renewed) void persist();
      return { email: session.email, renewed };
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
