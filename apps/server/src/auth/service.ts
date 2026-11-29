/**
 * Login por e-mail com código, e as sessões.
 * - o código (6 dígitos) nunca é guardado: só o hash, em memória, por 10 minutos e 5 tentativas;
 * - falhas contam também por e-mail, atravessando a troca de código: 5 na janela bloqueiam o e-mail
 *   por 15 minutos, e cada bloqueio seguinte dobra (até 4 horas); entrar zera;
 * - há um teto global de códigos enviados por hora (contra usar o app para encher caixas alheias);
 * - a sessão é um token aleatório; no servidor fica só o hash dele, num documento durável;
 * - cada uso da sessão empurra a validade para a frente (renovação deslizante), mas nunca além do
 *   teto absoluto contado da criação (1 ano por padrão).
 * Sem nada de Node: quem guarda em disco é o DocStore que vem de fora.
 */

import type { Mailer } from "../mail/mailer.ts";
import { maskEmail } from "../mail/mailer.ts";
import { constantTimeEqual, randomCode, randomToken, sha256Hex } from "./crypto.ts";
import type { DocStore } from "./store.ts";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;
export const DEFAULT_SESSION_TTL_MS = 60 * 24 * 60 * 60_000;
/** Teto absoluto da sessão, contado da criação, mesmo em uso. */
export const DEFAULT_SESSION_MAX_MS = 365 * 24 * 60 * 60_000;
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
  /** Falhas por e-mail na janela (somando todos os códigos) até bloquear o e-mail. */
  failuresPerEmail: number;
  /** Duração do primeiro bloqueio por e-mail; cada bloqueio seguinte dobra. */
  lockMs: number;
  /** Teto da duração do bloqueio por e-mail. */
  maxLockMs: number;
  /** Códigos enviados por hora, somando todos os e-mails. Acima disso, a resposta é a mesma e nada sai. */
  codesPerHour: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  windowMs: 15 * 60_000,
  requestsPerEmail: 5,
  requestsPerIp: 10,
  verifiesPerIp: 30,
  failuresPerEmail: 5,
  lockMs: 15 * 60_000,
  maxLockMs: 4 * 60 * 60_000,
  codesPerHour: 30,
};

/** Sem falha nova por este tempo, o e-mail esquece o histórico de bloqueios. */
export const FAILURE_MEMORY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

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
  | { ok: true }
  | { ok: false; reason: "unavailable" }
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

interface FailureRecord {
  /** Falhas na janela atual. */
  count: number;
  windowStart: number;
  /** Bloqueios já aplicados (cada um dobra o próximo). */
  locks: number;
  lockedUntil: number;
  lastFailureAt: number;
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
  const sessionMaxMs = options.sessionMaxMs && options.sessionMaxMs > 0 ? options.sessionMaxMs : DEFAULT_SESSION_MAX_MS;
  /** A validade nova de uma sessão usada em `t`: deslizante, mas nunca além do teto desde a criação. */
  const expiryFor = (createdAt: number, t: number) => Math.min(t + sessionTtlMs, createdAt + sessionMaxMs);
  const allowed = new Set((options.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const isAllowed = (email: string) => allowed.size === 0 || allowed.has(email);

  const pending = new Map<string, PendingCode>();
  const lastRequestAt = new Map<string, number>();
  const requestsByEmail = createWindowCounter(limits.windowMs, now);
  const requestsByIp = createWindowCounter(limits.windowMs, now);
  const verifiesByIp = createWindowCounter(limits.windowMs, now);
  const failures = new Map<string, FailureRecord>();
  const hourly = { start: Number.NEGATIVE_INFINITY, sent: 0, refused: 0 };

  /** Em quantos segundos o e-mail sai do bloqueio, ou 0 se não está bloqueado. */
  function lockedFor(email: string, t: number): number {
    const f = failures.get(email);
    return f && f.lockedUntil > t ? Math.max(1, Math.ceil((f.lockedUntil - t) / 1000)) : 0;
  }

  function recordFailure(email: string, t: number): void {
    let f = failures.get(email);
    if (f && t - f.lastFailureAt >= FAILURE_MEMORY_MS) f = undefined;
    if (!f) {
      if (failures.size >= MAX_TRACKED) {
        for (const [k, e] of failures) if (t - e.lastFailureAt >= FAILURE_MEMORY_MS) failures.delete(k);
        if (failures.size >= MAX_TRACKED) failures.delete(failures.keys().next().value as string);
      }
      f = { count: 0, windowStart: t, locks: 0, lockedUntil: 0, lastFailureAt: t };
      failures.set(email, f);
    }
    if (t - f.windowStart >= limits.windowMs) {
      f.count = 0;
      f.windowStart = t;
    }
    f.count += 1;
    f.lastFailureAt = t;
    if (f.count >= limits.failuresPerEmail) {
      const lockMs = Math.min(limits.maxLockMs, limits.lockMs * 2 ** f.locks);
      f.lockedUntil = t + lockMs;
      f.locks += 1;
      f.count = 0;
      f.windowStart = t;
      log(`login: ${maskEmail(email)} bloqueado por ${Math.round(lockMs / 60_000)} min depois de ${limits.failuresPerEmail} códigos errados`);
    }
  }

  /** Conta mais um envio no teto global por hora; `false` quando o teto já foi atingido. */
  function takeHourlySlot(email: string, t: number): boolean {
    if (t - hourly.start >= HOUR_MS) {
      if (hourly.refused > 0) {
        log(`login: ${hourly.refused} pedido(s) de código ficaram sem envio na última janela de 1 hora (teto de ${limits.codesPerHour}/hora)`);
      }
      hourly.start = t;
      hourly.sent = 0;
      hourly.refused = 0;
    }
    if (hourly.sent < limits.codesPerHour) {
      hourly.sent += 1;
      return true;
    }
    hourly.refused += 1;
    if (hourly.refused === 1) {
      const minutes = Math.max(1, Math.ceil((hourly.start + HOUR_MS - t) / 60_000));
      log(`login: teto de ${limits.codesPerHour} códigos por hora atingido; o pedido para ${maskEmail(email)} não envia e-mail (volta em ${minutes} min)`);
    }
    return false;
  }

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

      if (isAllowed(email) && takeHourlySlot(email, t)) {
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
      // bloqueado não confere nada: vale para qualquer e-mail, esteja na lista ou não
      const locked = lockedFor(email, t);
      if (locked) return { ok: false, reason: "limited", retryAfterS: locked };
      const entry = pending.get(email);
      // o hash é calculado e comparado mesmo sem código pendente, para o tempo não variar
      const given = await codeHash(email, code);
      const usable = entry !== undefined && entry.expiresAt > t && entry.attempts < MAX_CODE_ATTEMPTS;
      if (entry) entry.attempts += 1;
      const matches = constantTimeEqual(given, entry?.hash ?? "0".repeat(64));
      if (entry && (!usable || entry.attempts >= MAX_CODE_ATTEMPTS || matches)) pending.delete(email);
      if (!usable || !matches) {
        recordFailure(email, t);
        return { ok: false, reason: "invalid" };
      }
      failures.delete(email);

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
