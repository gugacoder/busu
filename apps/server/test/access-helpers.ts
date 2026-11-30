/** O app inteiro com login e acesso de verdade, relógio controlado e um "e-mail" que só anota. */

import type { Hono } from "hono";
import { createHash } from "../src/access/key.ts";
import { createAccessService } from "../src/access/service.ts";
import { ACCESS_DOC, type AccessState } from "../src/access/state.ts";
import { createAccountService } from "../src/account/route.ts";
import { createApp } from "../src/app.ts";
import { type AuthLimits, createAuthService, sessionEmails } from "../src/auth/service.ts";
import { createMemoryDocStore, type DocStore } from "../src/auth/store.ts";
import type { MailMessage } from "../src/mail/mailer.ts";
import { cookiesOf } from "./helpers.ts";

export const ORIGIN = "http://localhost";
export const PUBLIC_URL = "https://busu.example.com";
export const FIXED = "operator@example.com";
export const KEY = "k".repeat(32);
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/** Sem os limites por rede, para os testes poderem entrar com muita gente. */
const ROOMY: Partial<AuthLimits> = { requestsPerNet: 1e6, verifiesPerNet: 1e6, codesPerHour: 1e6, codesPerDay: 1e6 };

export interface SetupOptions {
  store?: DocStore;
  clock?: { t: number };
  fixed?: string | null;
  key?: string;
  noticesPerDay?: number;
  limits?: Partial<AuthLimits>;
  /** Rotas a mais, postas depois das do app. */
  extra?: (app: Hono) => void;
}

export function setup(options: SetupOptions = {}) {
  const clock = options.clock ?? { t: 1_700_000_000_000 };
  const now = () => clock.t;
  const store = options.store ?? createMemoryDocStore();
  const codes: { email: string; code: string }[] = [];
  const notices: ({ to: string } & MailMessage)[] = [];
  const mail = { failing: false };
  const logs: string[] = [];
  const log = (line: string) => void logs.push(line);
  const access = createAccessService({
    store,
    hash: createHash(options.key ?? KEY),
    operatorEmail: options.fixed === undefined ? FIXED : options.fixed,
    publicUrl: PUBLIC_URL,
    mailer: {
      async sendNotice(to, message) {
        notices.push({ to, ...message });
        if (mail.failing) throw new Error("fora do ar");
      },
    },
    ...(options.noticesPerDay ? { noticesPerDay: options.noticesPerDay } : {}),
    existingEmails: () => sessionEmails(store, clock.t),
    now,
    log,
  });
  const auth = createAuthService({
    store,
    mailer: {
      async sendLoginCode(email, code) {
        codes.push({ email, code });
      },
    },
    admit: (email) => access.admit(email),
    isOperator: async (email) => ["fixed", "operator"].includes((await access.standing(email)) ?? ""),
    limits: { ...ROOMY, ...options.limits },
    now,
    log,
  });
  const app = createApp({
    auth: { service: auth, access, remoteAddress: (c) => c.req.header("x-test-ip") },
    accounts: createAccountService(store, now),
  });

  options.extra?.(app);

  let nextIp = 0;
  /** Um navegador com a sua rede e os seus cookies. */
  function browser(ip = `10.1.${Math.floor(++nextIp / 250)}.${nextIp % 250}`) {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const res = await app.request(path, {
        method,
        headers: {
          "x-test-ip": ip,
          ...(method === "GET" ? {} : { origin: ORIGIN, "content-type": "application/json" }),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      });
      for (const pair of cookiesOf(res)) jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
      return res;
    };
    return {
      jar,
      call,
      get: (path: string) => call("GET", path),
      post: (path: string, body: unknown = {}) => call("POST", path, body),
      /** O status, e lança com a mensagem se não for o esperado. */
      async ok(path: string, body: unknown = {}) {
        const res = await call("POST", path, body);
        if (res.status !== 200) throw new Error(`${path}: ${res.status} ${await res.text()}`);
      },
      async json(path: string) {
        return (await call("GET", path)).json() as Promise<any>;
      },
      status: async () => ((await (await call("GET", "/api/auth/me")).json()) as any).access,
      list: async (section: string) =>
        ((await (await call("GET", `/api/people/list?section=${section}`)).json()) as any).items as any[],
      login: async (email: string) => {
        await call("POST", "/api/auth/request", { email });
        const code = codes.filter((c) => c.email === email).at(-1)?.code;
        return call("POST", "/api/auth/verify", { email, code });
      },
    };
  }
  type Browser = ReturnType<typeof browser>;

  /** Entra com o e-mail num navegador novo; o código certo precisa ser aceito. */
  async function enter(email: string): Promise<Browser> {
    const b = browser();
    const res = await b.login(email);
    if (res.status !== 200) throw new Error(`login de ${email}: ${res.status} ${await res.text()}`);
    return b;
  }
  /** Um member, aprovado pelo fixo. */
  async function member(email: string, operator?: Browser): Promise<Browser> {
    const b = await enter(email);
    await (operator ?? (await enter(FIXED))).ok("/api/people/approve", { email });
    return b;
  }
  /** Um operator promovido. */
  async function promoted(email: string, fixed?: Browser): Promise<Browser> {
    await (fixed ?? (await enter(FIXED))).ok("/api/people/promote", { email });
    const b = await enter(email);
    await b.ok("/api/access/accept-operator");
    return b;
  }
  const saved = async () => (await store.readStrict(ACCESS_DOC)) as AccessState;
  const flush = async () => {
    await access.flush();
    await auth.flush();
  };
  /** Outro processo sobre os mesmos dados. */
  const restart = (more: SetupOptions = {}) => setup({ ...options, store, clock, ...more });
  return { app, access, auth, store, clock, codes, notices, mail, logs, browser, enter, member, promoted, saved, flush, restart };
}

export type World = ReturnType<typeof setup>;
export type TestBrowser = ReturnType<World["browser"]>;
