/** Per-IP request limit for `/api/*`: fixed window, in memory, no Node-only APIs (the caller supplies the socket IP). */

import type { Context, MiddlewareHandler } from "hono";

export interface RateLimitOptions {
  /** Requests allowed per IP in one window. 0 or less disables the limit. */
  limit: number;
  /** Window length in ms (default 60 000). */
  windowMs?: number;
  /** Believe `X-Forwarded-For` (only when a trusted proxy such as Traefik is in front). */
  trustProxy?: boolean;
  /** Address of the TCP peer, used when the proxy is not trusted or sends no header. */
  remoteAddress?: (c: Context) => string | undefined;
  now?: () => number;
  /** Safety cap on tracked IPs; when exceeded, expired entries are dropped first, then the oldest. */
  maxTracked?: number;
}

/** With one trusted proxy, the last `X-Forwarded-For` entry is the one the proxy itself saw; earlier ones are client-controlled. */
/** Alguns proxies mandam `IP:porta`: com a porta, cada conexão teria o seu próprio limite. */
function withoutPort(address: string): string {
  return /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(address)?.[1] ?? /^\[(.+)\]:\d+$/.exec(address)?.[1] ?? address;
}

export function clientIp(c: Context, options: Pick<RateLimitOptions, "trustProxy" | "remoteAddress">): string {
  if (options.trustProxy) {
    const parts = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return withoutPort(last);
  }
  return options.remoteAddress?.(c) ?? "unknown";
}

export function createRateLimit(options: RateLimitOptions): MiddlewareHandler {
  const limit = options.limit;
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  const maxTracked = options.maxTracked ?? 10_000;
  const hits = new Map<string, { start: number; count: number }>();

  return async (c, next) => {
    if (!(limit > 0)) return next();
    const t = now();
    const ip = clientIp(c, options);
    let entry = hits.get(ip);
    if (!entry || t - entry.start >= windowMs) {
      if (hits.size >= maxTracked) {
        for (const [key, e] of hits) if (t - e.start >= windowMs) hits.delete(key);
        if (hits.size >= maxTracked) hits.delete(hits.keys().next().value as string);
      }
      entry = { start: t, count: 0 };
      hits.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((entry.start + windowMs - t) / 1000));
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "Muitos pedidos em pouco tempo. Tente de novo em instantes." }, 429);
    }
    return next();
  };
}
