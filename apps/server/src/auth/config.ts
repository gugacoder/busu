/**
 * A configuração do login a partir das variáveis de ambiente, conferida antes de o servidor subir.
 * Sem nada de Node: node.ts passa `process.env` e decide o que fazer com um erro (recusar subir).
 *
 * Em produção (`NODE_ENV=production`):
 * - `AUTH_ALLOWED_EMAILS` vazia só é aceita com `AUTH_OPEN_SIGNUP=1` explícito (senão qualquer um usa o
 *   app para mandar códigos a caixas alheias);
 * - `AUTH_DEV_LOG_CODES=1` é recusado (o código de login nunca vai ao registro em produção);
 * - o cookie de sessão é sempre `Secure`.
 * Fora de produção, o código só vai ao registro com `AUTH_DEV_LOG_CODES=1` (o `npm run dev` liga).
 */

import { DEFAULT_AUTH_LIMITS, parseAllowedEmails } from "./service.ts";

const DAY_MS = 24 * 60 * 60_000;

export interface LoginConfig {
  production: boolean;
  allowedEmails: string[];
  /** Lista vazia de propósito: qualquer e-mail pode entrar. */
  openSignup: boolean;
  /** Como o código sai: pela API de e-mail, no registro (só desenvolvimento) ou não sai (503). */
  delivery: { kind: "hostinger"; apiKey: string; from: string; baseUrl?: string } | { kind: "log" } | { kind: "none" };
  sessionTtlMs: number;
  sessionMaxMs: number;
  codesPerHour: number;
  codesPerDay: number;
  secureCookie: boolean;
}

export type LoginConfigResult = { ok: true; config: LoginConfig } | { ok: false; error: string };

type Env = Record<string, string | undefined>;

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loginConfigFromEnv(env: Env): LoginConfigResult {
  const production = env["NODE_ENV"] === "production";
  const allowedEmails = parseAllowedEmails(env["AUTH_ALLOWED_EMAILS"]);
  const openSignup = env["AUTH_OPEN_SIGNUP"] === "1";
  const devLogCodes = env["AUTH_DEV_LOG_CODES"] === "1";

  if (production && allowedEmails.length === 0 && !openSignup) {
    return {
      ok: false,
      error:
        "recuso subir: AUTH_ALLOWED_EMAILS está vazia em produção. Defina quem pode entrar " +
        "(AUTH_ALLOWED_EMAILS=a@example.com,b@example.com) ou, para aceitar qualquer e-mail de propósito, AUTH_OPEN_SIGNUP=1.",
    };
  }
  if (production && devLogCodes) {
    return {
      ok: false,
      error: "recuso subir: AUTH_DEV_LOG_CODES=1 escreve o código de login no registro e não vale em produção. Tire essa variável.",
    };
  }

  const apiKey = env["HOSTINGER_MAIL_API_KEY"] || "";
  const from = env["MAIL_FROM"] || "";
  const baseUrl = env["MAIL_API_BASE"] || "";
  const delivery: LoginConfig["delivery"] =
    apiKey && from
      ? { kind: "hostinger", apiKey, from, ...(baseUrl ? { baseUrl } : {}) }
      : devLogCodes
        ? { kind: "log" }
        : { kind: "none" };

  return {
    ok: true,
    config: {
      production,
      allowedEmails,
      openSignup: allowedEmails.length === 0,
      delivery,
      sessionTtlMs: positive(env["SESSION_TTL_DAYS"], 60) * DAY_MS,
      sessionMaxMs: positive(env["SESSION_MAX_DAYS"], 365) * DAY_MS,
      codesPerHour: Math.max(1, Math.floor(positive(env["AUTH_MAX_CODES_PER_HOUR"], DEFAULT_AUTH_LIMITS.codesPerHour))),
      codesPerDay: Math.max(1, Math.floor(positive(env["AUTH_MAX_CODES_PER_DAY"], DEFAULT_AUTH_LIMITS.codesPerDay))),
      secureCookie: production,
    },
  };
}

/** A linha do registro de subida sobre o login (sem segredos, sem endereços). */
export function describeLoginConfig(config: LoginConfig): string {
  const delivery =
    config.delivery.kind === "hostinger"
      ? "código de login enviado por e-mail"
      : config.delivery.kind === "log"
        ? "AUTH_DEV_LOG_CODES=1: o código de login sai neste registro (só desenvolvimento)"
        : "LOGIN INDISPONÍVEL: envio de e-mail não configurado (defina HOSTINGER_MAIL_API_KEY e MAIL_FROM; em desenvolvimento, AUTH_DEV_LOG_CODES=1)";
  const who = config.openSignup
    ? config.production
      ? "AUTH_OPEN_SIGNUP=1: qualquer e-mail pode entrar"
      : "qualquer e-mail pode entrar"
    : `${config.allowedEmails.length} e-mail(s) na lista`;
  return `login: ${delivery}; ${who}; até ${config.codesPerHour} códigos por hora e ${config.codesPerDay} por dia`;
}
