/**
 * A configuração do login a partir das variáveis de ambiente, conferida antes de o servidor subir.
 * node.ts passa `process.env` e decide o que fazer com um erro (recusar subir).
 *
 * Em produção (`NODE_ENV=production`):
 * - `OPERATOR_EMAIL` (quem aprova a entrada dos outros) e `PUBLIC_URL` (os links dos e-mails) são obrigatórias;
 * - `AUTH_DEV_LOG_CODES=1` é recusado (o código de login nunca vai ao registro em produção);
 * - o cookie de sessão é sempre `Secure`.
 * Fora de produção, o código só vai ao registro com `AUTH_DEV_LOG_CODES=1` (o `npm run dev` liga).
 */

import { MIN_KEY_LENGTH } from "../access/key.ts";
import { DEFAULT_NOTICES_PER_DAY } from "../access/service.ts";
import { MAX_OPERATORS } from "../access/state.ts";
import { normalizeEmail } from "./email.ts";
import { DEFAULT_AUTH_LIMITS } from "./service.ts";

/** Códigos, reserva dos operators e avisos, somados, ficam abaixo disto por dia (o limite da caixa que envia). */
export const MAX_MAILS_PER_DAY = 1000;
/** Quanto a reserva de códigos de todos os operators pode somar num dia. */
export const MAX_RESERVE_PER_DAY = MAX_OPERATORS * DEFAULT_AUTH_LIMITS.reservePerDay;

const DAY_MS = 24 * 60 * 60_000;

export interface LoginConfig {
  production: boolean;
  /** O operator fixo; `null` só fora de produção. */
  operatorEmail: string | null;
  /** O endereço público do app, sem barra no fim. */
  publicUrl: string;
  /** Chave dos HMAC; sem ela, vale o arquivo em DATA_DIR. */
  accessKey?: string;
  noticesPerDay: number;
  /** Linhas para o registro de subida. */
  warnings: string[];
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

/** Só o endereço (`https://busu.example.com`), sem caminho; fora de produção, `http` também vale. */
function parsePublicUrl(raw: string, production: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const scheme = url.protocol === "https:" || (!production && url.protocol === "http:");
  const bare = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  return scheme && bare ? url.origin : null;
}

export function loginConfigFromEnv(env: Env): LoginConfigResult {
  const production = env["NODE_ENV"] === "production";
  const devLogCodes = env["AUTH_DEV_LOG_CODES"] === "1";

  const refuse = (error: string): LoginConfigResult => ({ ok: false, error: `recuso subir: ${error}` });

  const rawOperator = env["OPERATOR_EMAIL"]?.trim() ?? "";
  const operatorEmail = normalizeEmail(rawOperator);
  if (rawOperator && !operatorEmail) return refuse("OPERATOR_EMAIL não é um e-mail válido.");
  if (production && !operatorEmail) {
    return refuse("OPERATOR_EMAIL está vazia em produção. Defina o e-mail de quem aprova a entrada (OPERATOR_EMAIL=operator@example.com).");
  }

  const rawUrl = env["PUBLIC_URL"]?.trim() ?? "";
  if (production && !rawUrl) {
    return refuse("PUBLIC_URL está vazia em produção. Defina o endereço do app (PUBLIC_URL=https://busu.example.com).");
  }
  const publicUrl = parsePublicUrl(rawUrl || `http://127.0.0.1:${env["PORT"] || "8787"}`, production);
  if (!publicUrl) {
    return refuse(`PUBLIC_URL precisa ser só o endereço do app${production ? ", com https" : ""}, como https://busu.example.com.`);
  }

  const accessKey = env["ACCESS_KEY"]?.trim() || undefined;
  if (accessKey && accessKey.length < MIN_KEY_LENGTH) return refuse(`ACCESS_KEY precisa ter pelo menos ${MIN_KEY_LENGTH} caracteres.`);

  const codesPerHour = Math.max(1, Math.floor(positive(env["AUTH_MAX_CODES_PER_HOUR"], DEFAULT_AUTH_LIMITS.codesPerHour)));
  const codesPerDay = Math.max(1, Math.floor(positive(env["AUTH_MAX_CODES_PER_DAY"], DEFAULT_AUTH_LIMITS.codesPerDay)));
  const noticesPerDay = Math.max(1, Math.floor(positive(env["MAIL_MAX_NOTICES_PER_DAY"], DEFAULT_NOTICES_PER_DAY)));
  if (codesPerDay + noticesPerDay + MAX_RESERVE_PER_DAY >= MAX_MAILS_PER_DAY) {
    return refuse(
      `AUTH_MAX_CODES_PER_DAY (${codesPerDay}), MAIL_MAX_NOTICES_PER_DAY (${noticesPerDay}) e a reserva dos operators ` +
        `(${MAX_RESERVE_PER_DAY}) somam ${MAX_MAILS_PER_DAY} ou mais e-mails por dia. Diminua um dos dois primeiros.`,
    );
  }

  const warnings = ["AUTH_ALLOWED_EMAILS", "AUTH_OPEN_SIGNUP"]
    .filter((name) => env[name])
    .map((name) => `AVISO: ${name} não vale mais e foi ignorada; quem entra agora depende de aprovação ou convite. Tire essa variável.`);
  if (production && devLogCodes) {
    return refuse("AUTH_DEV_LOG_CODES=1 escreve o código de login no registro e não vale em produção. Tire essa variável.");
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
      operatorEmail,
      publicUrl,
      ...(accessKey ? { accessKey } : {}),
      noticesPerDay,
      warnings,
      delivery,
      sessionTtlMs: positive(env["SESSION_TTL_DAYS"], 60) * DAY_MS,
      sessionMaxMs: positive(env["SESSION_MAX_DAYS"], 365) * DAY_MS,
      codesPerHour,
      codesPerDay,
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
  const who = config.operatorEmail ? "entrada por aprovação ou convite" : "SEM OPERATOR_EMAIL: ninguém pode aprovar a entrada";
  return (
    `login: ${delivery}; ${who}; até ${config.codesPerHour} códigos por hora e ${config.codesPerDay} por dia, ` +
    `mais ${config.noticesPerDay} avisos e convites por dia`
  );
}
