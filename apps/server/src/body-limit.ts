/**
 * Teto de tamanho do corpo em `/api/*`, antes de qualquer leitura (e antes da guarda de CSRF): um POST
 * enorme recebe 413 sem ser lido inteiro para a memória. Vale com `Content-Length` e também sem ele
 * (corpo em pedaços): o `bodyLimit` do Hono conta os bytes enquanto lê e para ao passar do teto.
 */

import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

/** Login (`/api/auth/*`): um e-mail e um código cabem com folga. */
export const AUTH_BODY_LIMIT = 4 * 1024;
/** Dados da conta (`PUT /api/account`): trajetos, lugares e tema. */
export const ACCOUNT_BODY_LIMIT = 128 * 1024;
/**
 * Qualquer outra rota `/api/*` (todas são GET hoje). Uma rota nova que receba corpo maior que 1 KB
 * responde 413 sem aviso: dê a ela um teto próprio aqui.
 */
export const DEFAULT_BODY_LIMIT = 1024;

export interface BodyTooLargeResponse {
  error: string;
}

function tooLarge(message: string) {
  return (c: Context) => {
    c.header("Cache-Control", "no-store");
    return c.json<BodyTooLargeResponse>({ error: message }, 413);
  };
}

export function createApiBodyLimit(): MiddlewareHandler {
  const auth = bodyLimit({ maxSize: AUTH_BODY_LIMIT, onError: tooLarge("Pedido grande demais.") });
  const account = bodyLimit({ maxSize: ACCOUNT_BODY_LIMIT, onError: tooLarge("Dados demais para guardar na conta.") });
  const other = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT, onError: tooLarge("Pedido grande demais.") });
  return (c, next) => {
    const path = c.req.path;
    if (path.startsWith("/api/auth/")) return auth(c, next);
    if (path === "/api/account") return account(c, next);
    return other(c, next);
  };
}
