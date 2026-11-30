/** Limite por conta numa rota de dados: pedidos por minuto e ao mesmo tempo. Vem DEPOIS da guarda de sessão. */

import type { MiddlewareHandler } from "hono";
import { createQuota } from "./quota.ts";

export interface AccountLimitOptions {
  perMinute: number;
  concurrent: number;
  now?: () => number;
}

export const JOURNEYS_ACCOUNT_LIMIT: AccountLimitOptions = { perMinute: 60, concurrent: 10 };
export const GEOCODE_ACCOUNT_LIMIT: AccountLimitOptions = { perMinute: 30, concurrent: 3 };
/** A própria situação e os convites de member. Uma conta que entra e sai da fila sem parar esbarra aqui. */
export const ACCESS_ACCOUNT_LIMIT: AccountLimitOptions = { perMinute: 20, concurrent: 5 };
/** "Pessoas": cada ação recarrega o resumo e a lista. */
export const PEOPLE_ACCOUNT_LIMIT: AccountLimitOptions = { perMinute: 90, concurrent: 6 };

/** Gravar os dados da conta: usa a mesma fila de disco que o login. */
export const ACCOUNT_WRITE_LIMIT: AccountLimitOptions = { perMinute: 20, concurrent: 3 };

export function createAccountLimit(options: AccountLimitOptions): MiddlewareHandler {
  const perMinute = createQuota({ limit: options.perMinute, windowMs: 60_000, now: options.now ?? Date.now });
  /** Só contas com pedido em andamento. */
  const active = new Map<string, number>();

  return async (c, next) => {
    const account = c.get("accountEmail") as string | undefined;
    if (account === undefined) return next(); // app sem login (testes das rotas de dados)
    const running = active.get(account) ?? 0;
    const wait = running >= options.concurrent ? 1 : perMinute.wait(account);
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return c.json({ error: "Muitos pedidos desta conta em pouco tempo. Tente de novo em instantes." }, 429);
    }
    perMinute.take(account);
    active.set(account, running + 1);
    try {
      await next();
    } finally {
      const left = (active.get(account) ?? 1) - 1;
      if (left > 0) active.set(account, left);
      else active.delete(account);
    }
  };
}
