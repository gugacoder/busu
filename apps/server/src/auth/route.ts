/**
 * Rotas de login (`/api/auth/*`), a guarda de sessão das outras rotas `/api/*` e a proteção contra
 * pedido forjado de outro site (CSRF). O cookie é `HttpOnly; SameSite=Lax; Path=/`; `Secure` sempre em
 * produção (`secureCookie`), e fora dela quando o pedido chegou por HTTPS (direto, ou pelo proxy de
 * confiança via `X-Forwarded-Proto`), para http://127.0.0.1 seguir funcionando em desenvolvimento.
 * O limite de tamanho do corpo fica antes de tudo isto (body-limit.ts, em createApp).
 */

import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { clientIp } from "../rate-limit.ts";
import { normalizeEmail } from "./email.ts";
import { type AuthService, CODE_TTL_MS } from "./service.ts";

export const SESSION_COOKIE = "busu_session";
/**
 * O desafio do código: prende o código ao navegador que o pediu. Com HTTPS, o prefixo `__Host-` impede
 * que outro subdomínio plante um; em desenvolvimento por HTTP o navegador recusaria esse nome.
 */
export const LOGIN_COOKIE = "__Host-busu_login";
export const DEV_LOGIN_COOKIE = "busu_login";

export interface AuthRouteOptions {
  service: AuthService;
  /** Acredita em `X-Forwarded-For`/`-Proto`/`-Host` (só atrás de um proxy de confiança). */
  trustProxy?: boolean;
  /** Cookie sempre `Secure`, sem olhar o pedido (produção). */
  secureCookie?: boolean;
  remoteAddress?: (c: Context) => string | undefined;
}

declare module "hono" {
  interface ContextVariableMap {
    /** O e-mail da sessão, posto pela guarda nas rotas que exigem login. */
    accountEmail: string;
  }
}

export interface AuthErrorResponse {
  error: string;
}

const firstOf = (header: string | undefined) => header?.split(",")[0]?.trim().toLowerCase() || undefined;

function isHttps(c: Context, trustProxy: boolean): boolean {
  if (trustProxy && firstOf(c.req.header("x-forwarded-proto")) === "https") return true;
  return new URL(c.req.url).protocol === "https:";
}

/** O `Origin` do pedido é o próprio app? Sem `Origin`, não é. */
export function isSameOrigin(c: Context, trustProxy: boolean): boolean {
  const origin = c.req.header("origin");
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const own = new Set<string>([new URL(c.req.url).host.toLowerCase()]);
  const hostHeader = c.req.header("host")?.trim().toLowerCase();
  if (hostHeader) own.add(hostHeader);
  if (trustProxy) {
    const forwarded = firstOf(c.req.header("x-forwarded-host"));
    if (forwarded) own.add(forwarded);
  }
  return own.has(host);
}

/**
 * Todo pedido que muda algo em `/api/*` precisa vir do próprio app: `Origin` igual ao endereço do
 * servidor. O navegador sempre manda `Origin` em POST/PUT/DELETE; um formulário de outro site não passa.
 */
export function createCsrfGuard(trustProxy: boolean): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    if (!isSameOrigin(c, trustProxy)) {
      return c.json<AuthErrorResponse>({ error: "Pedido recusado: ele não veio do app." }, 403);
    }
    return next();
  };
}

async function readJsonBody(c: Context): Promise<Record<string, unknown> | null> {
  if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  try {
    const body: unknown = await c.req.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function registerAuth(app: Hono, options: AuthRouteOptions): void {
  const { service } = options;
  const trustProxy = options.trustProxy === true;
  const secureOf = (c: Context) => options.secureCookie === true || isHttps(c, trustProxy);
  const ipOf = (c: Context) => clientIp(c, { trustProxy, ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}) });

  /** `expiresInMs`: quanto falta para a sessão vencer, já com o teto absoluto (o cookie não passa dele). */
  const issueCookie = (c: Context, token: string, expiresInMs: number) =>
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: secureOf(c),
      // o navegador corta em 400 dias; a validade que conta é a do servidor
      maxAge: Math.max(0, Math.min(Math.floor(expiresInMs / 1000), 400 * 24 * 60 * 60)),
    });
  const clearCookie = (c: Context) => deleteCookie(c, SESSION_COOKIE, { path: "/", secure: secureOf(c) });

  const loginCookieOf = (c: Context) => (secureOf(c) ? LOGIN_COOKIE : DEV_LOGIN_COOKIE);
  const loginCookieOptions = (c: Context) => ({ httpOnly: true, sameSite: "Strict", path: "/", secure: secureOf(c) }) as const;

  // nada de /api/* fica em cache de navegador, proxy ou service worker
  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
  });
  app.use("/api/*", createCsrfGuard(trustProxy));

  app.post("/api/auth/request", async (c) => {
    const email = normalizeEmail((await readJsonBody(c))?.["email"]);
    if (!email) return c.json<AuthErrorResponse>({ error: "Digite um e-mail válido." }, 400);
    const result = await service.requestCode(email, ipOf(c), getCookie(c, loginCookieOf(c)));
    if (result.ok) {
      setCookie(c, loginCookieOf(c), result.challenge, { ...loginCookieOptions(c), maxAge: CODE_TTL_MS / 1000 });
      return c.json({ ok: true });
    }
    // as recusas não trocam o cookie: um código que já chegou continua valendo
    if (result.reason === "exhausted") {
      return c.json<AuthErrorResponse>({ error: "Não conseguimos enviar códigos agora. Tente mais tarde." }, 503);
    }
    if (result.reason === "unavailable") {
      return c.json<AuthErrorResponse>({ error: "Login indisponível: envio de e-mail não configurado." }, 503);
    }
    c.header("Retry-After", String(result.retryAfterS));
    return c.json({ error: "Muitos pedidos de código. Espere um pouco e tente de novo.", retryAfterS: result.retryAfterS }, 429);
  });

  app.post("/api/auth/verify", async (c) => {
    const body = await readJsonBody(c);
    const email = normalizeEmail(body?.["email"]);
    const code = typeof body?.["code"] === "string" ? body["code"].replace(/\s+/g, "") : "";
    if (!email || !/^\d{6}$/.test(code)) {
      return c.json<AuthErrorResponse>({ error: "Digite os 6 números do código." }, 400);
    }
    const result = await service.verifyCode(email, code, ipOf(c), getCookie(c, loginCookieOf(c)));
    if (result.ok) {
      issueCookie(c, result.token, result.expiresInMs);
      deleteCookie(c, loginCookieOf(c), loginCookieOptions(c));
      return c.json({ email: result.email });
    }
    if (result.reason === "limited") {
      c.header("Retry-After", String(result.retryAfterS));
      return c.json({ error: "Muitas tentativas. Espere um pouco e tente de novo.", retryAfterS: result.retryAfterS }, 429);
    }
    return c.json<AuthErrorResponse>(
      { error: "Código incorreto ou vencido. Use o último código, no mesmo navegador em que o pediu, ou peça outro." },
      400,
    );
  });

  app.get("/api/auth/me", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = await service.authenticate(token);
    if (!session || !token) return c.json<AuthErrorResponse>({ error: "Entre para continuar." }, 401);
    issueCookie(c, token, session.expiresInMs); // abrir o app renova também a validade do cookie
    return c.json({ email: session.email });
  });

  app.post("/api/auth/logout", async (c) => {
    await service.logout(getCookie(c, SESSION_COOKIE));
    clearCookie(c);
    return c.json({ ok: true });
  });

  // daqui para baixo, tudo em /api/* exige sessão
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/auth/")) return next();
    const token = getCookie(c, SESSION_COOKIE);
    const session = await service.authenticate(token);
    if (!session || !token) return c.json<AuthErrorResponse>({ error: "Entre para continuar." }, 401);
    if (session.renewed) issueCookie(c, token, session.expiresInMs);
    c.set("accountEmail", session.email);
    return next();
  });
}
