/**
 * Rotas de login (`/api/auth/*`), a guarda de todas as rotas `/api/*` (sessão, acesso e papel, pela tabela
 * de access/policy.ts) e a proteção contra pedido forjado de outro site (CSRF). O cookie é `HttpOnly; SameSite=Lax; Path=/`; `Secure` sempre em
 * produção (`secureCookie`), e fora dela quando o pedido chegou por HTTPS (direto, ou pelo proxy de
 * confiança via `X-Forwarded-Proto`), para http://127.0.0.1 seguir funcionando em desenvolvimento.
 * O limite de tamanho do corpo fica antes de tudo isto (body-limit.ts, em createApp).
 */

import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AccessErrorResponse, AccessInfo } from "../access/contract.ts";
import { allows, levelFor } from "../access/policy.ts";
import type { AccessService } from "../access/service.ts";
import { clientIp } from "../rate-limit.ts";
import { normalizeEmail } from "./email.ts";
import { type AuthService, CODE_TTL_MS } from "./service.ts";
import { StorageFullError } from "./store.ts";

/**
 * A sessão. Com HTTPS só vale o nome com `__Host-`: outro subdomínio não consegue plantar a sessão dele.
 * O nome simples é para desenvolvimento por HTTP e nunca é aceito com HTTPS.
 */
export const SESSION_COOKIE = "__Host-busu_session";
export const DEV_SESSION_COOKIE = "busu_session";
/**
 * O desafio do código: prende o código ao navegador que o pediu. Com HTTPS, o prefixo `__Host-` impede
 * que outro subdomínio plante um; em desenvolvimento por HTTP o navegador recusaria esse nome.
 */
export const LOGIN_COOKIE = "__Host-busu_login";
export const DEV_LOGIN_COOKIE = "busu_login";

export interface AuthRouteOptions {
  service: AuthService;
  /** Quem tem acesso e com que papel: consultado a cada pedido, não só no login. */
  access: AccessService;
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

export type AuthErrorResponse = AccessErrorResponse;

/** Resposta do código certo e de `GET /api/auth/me`. */
export interface SessionResponse {
  email: string;
  access: AccessInfo;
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

export async function readJsonBody(c: Context): Promise<Record<string, unknown> | null> {
  if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  try {
    const body: unknown = await c.req.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function registerAuth(app: Hono, options: AuthRouteOptions): void {
  const { service, access } = options;
  const trustProxy = options.trustProxy === true;
  const secureOf = (c: Context) => options.secureCookie === true || isHttps(c, trustProxy);
  const ipOf = (c: Context) => clientIp(c, { trustProxy, ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}) });

  const sessionCookieOf = (c: Context) => (secureOf(c) ? SESSION_COOKIE : DEV_SESSION_COOKIE);
  const sessionToken = (c: Context) => getCookie(c, sessionCookieOf(c));

  /** `expiresInMs`: quanto falta para a sessão vencer, já com o teto absoluto (o cookie não passa dele). */
  const issueCookie = (c: Context, token: string, expiresInMs: number) =>
    setCookie(c, sessionCookieOf(c), token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: secureOf(c),
      // o navegador corta em 400 dias; a validade que conta é a do servidor
      maxAge: Math.max(0, Math.min(Math.floor(expiresInMs / 1000), 400 * 24 * 60 * 60)),
    });
  const clearCookie = (c: Context) => deleteCookie(c, sessionCookieOf(c), { path: "/", secure: secureOf(c) });

  const loginCookieOf = (c: Context) => (secureOf(c) ? LOGIN_COOKIE : DEV_LOGIN_COOKIE);
  const loginCookieOptions = (c: Context) => ({ httpOnly: true, sameSite: "Strict", path: "/", secure: secureOf(c) }) as const;

  // nada de /api/* fica em cache de navegador, proxy ou service worker
  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
  });
  app.use("/api/*", createCsrfGuard(trustProxy));

  /** 401; se a sessão acabou porque a pessoa perdeu o acesso (e ele não voltou), a resposta diz. */
  const unauthorized = async (c: Context, token: string | undefined) => {
    const lost = await service.lostAccessOf(token);
    if (lost !== null && (await access.standing(lost)) === null) {
      return c.json<AuthErrorResponse>({ error: "Seu acesso ao Busu foi removido.", reason: "access_removed" }, 401);
    }
    return c.json<AuthErrorResponse>({ error: "Entre para continuar." }, 401);
  };

  // a guarda vem antes de qualquer rota de /api/*: o que a tabela não conhece exige acesso
  app.use("/api/*", async (c, next) => {
    const level = levelFor(c.req.method, c.req.path);
    if (level === "public") return next();
    const token = sessionToken(c);
    const session = await service.authenticate(token);
    if (!session || !token) return unauthorized(c, token);
    const standing = await access.standing(session.email);
    if (!allows(level, standing)) {
      return standing === null
        ? c.json<AuthErrorResponse>({ error: "Seu acesso ainda não está liberado.", reason: "no_access" }, 403)
        : c.json<AuthErrorResponse>({ error: "Esta área não está disponível para a sua conta.", reason: "forbidden" }, 403);
    }
    if (session.renewed) issueCookie(c, token, session.expiresInMs);
    c.set("accountEmail", session.email);
    return next();
  });

  app.post("/api/auth/request", async (c) => {
    const email = normalizeEmail((await readJsonBody(c))?.["email"]);
    if (!email) return c.json<AuthErrorResponse>({ error: "Digite um e-mail válido." }, 400);
    const result = await service.requestCode(email, ipOf(c), getCookie(c, loginCookieOf(c)));
    if (!result.ok && result.reason === "unavailable") {
      return c.json<AuthErrorResponse>({ error: "Login indisponível: envio de e-mail não configurado." }, 503);
    }
    // numa recusa, o valor é o que o navegador já tinha (um código que chegou continua valendo) ou um novo,
    // igual para todos: ver a reserva dos operators em service.ts
    setCookie(c, loginCookieOf(c), result.challenge, { ...loginCookieOptions(c), maxAge: CODE_TTL_MS / 1000 });
    if (result.ok) return c.json({ ok: true });
    if (result.reason === "exhausted") {
      return c.json<AuthErrorResponse>({ error: "Não conseguimos enviar códigos agora. Tente mais tarde." }, 503);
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
    let result: Awaited<ReturnType<AuthService["verifyCode"]>>;
    try {
      result = await service.verifyCode(email, code, ipOf(c), getCookie(c, loginCookieOf(c)));
    } catch (error) {
      if (!(error instanceof StorageFullError)) throw error;
      return c.json<AuthErrorResponse>(
        { error: "O código está certo, mas não há espaço para guardar pedidos novos agora. Tente mais tarde.", reason: "storage_full" },
        507,
      );
    }
    if (result.ok) {
      issueCookie(c, result.token, result.expiresInMs);
      deleteCookie(c, loginCookieOf(c), loginCookieOptions(c));
      return c.json<SessionResponse>({ email: result.email, access: await access.info(result.email) });
    }
    if (result.reason === "queue_full") {
      return c.json<AuthErrorResponse>(
        {
          error: "O código está certo, mas a fila de pedidos está cheia agora. Seu pedido não foi guardado; tente de novo em alguns dias.",
          reason: "queue_full",
        },
        409,
      );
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
    const token = sessionToken(c);
    const session = await service.authenticate(token);
    if (!session || !token) return unauthorized(c, token);
    issueCookie(c, token, session.expiresInMs); // abrir o app renova também a validade do cookie
    await access.refresh(session.email).catch((error: unknown) => {
      if (!(error instanceof StorageFullError)) throw error; // sem espaço, a pessoa segue na fila
    });
    return c.json<SessionResponse>({ email: session.email, access: await access.info(session.email) });
  });

  app.post("/api/auth/logout", async (c) => {
    await service.logout(sessionToken(c));
    clearCookie(c);
    return c.json({ ok: true });
  });

  app.post("/api/auth/logout-all", async (c) => {
    try {
      await service.endSessions(c.get("accountEmail"));
    } catch {
      return c.json<AuthErrorResponse>({ error: "Não deu para encerrar as sessões agora. Tente de novo." }, 503);
    }
    clearCookie(c);
    return c.json({ ok: true });
  });
}
