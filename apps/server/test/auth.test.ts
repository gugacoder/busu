import { describe, expect, it } from "vitest";
import { createAccountService } from "../src/account/route.ts";
import { createApp } from "../src/app.ts";
import { constantTimeEqual, randomCode, randomToken } from "../src/auth/crypto.ts";
import { SESSION_COOKIE } from "../src/auth/route.ts";
import { describeLoginConfig, loginConfigFromEnv } from "../src/auth/config.ts";
import {
  type AuthLimits,
  CODE_TTL_MS,
  createAuthService,
  DEFAULT_SESSION_MAX_MS,
  DEFAULT_SESSION_TTL_MS,
  normalizeEmail,
  parseAllowedEmails,
  RESEND_WAIT_MS,
} from "../src/auth/service.ts";
import { createMemoryDocStore } from "../src/auth/store.ts";
import type { Mailer } from "../src/mail/mailer.ts";

const ORIGIN = "http://localhost";
const EMAIL = "teste@example.com";
const DAY = 24 * 60 * 60_000;

/** Um app com login, relógio controlado e um "e-mail" que só anota o que enviaria. */
function setup(
  opts: {
    allowed?: string[];
    mailer?: Mailer | null;
    trustProxy?: boolean;
    secureCookie?: boolean;
    sessionTtlMs?: number;
    sessionMaxMs?: number;
    limits?: Partial<AuthLimits>;
  } = {},
) {
  const clock = { t: 1_700_000_000_000 };
  const sent: { email: string; code: string }[] = [];
  const mailer: Mailer = {
    async sendLoginCode(email, code) {
      sent.push({ email, code });
    },
  };
  const store = createMemoryDocStore();
  const logs: string[] = [];
  const service = createAuthService({
    store,
    mailer: opts.mailer === undefined ? mailer : opts.mailer,
    now: () => clock.t,
    log: (line) => logs.push(line),
    ...(opts.allowed ? { allowedEmails: opts.allowed } : {}),
    ...(opts.sessionTtlMs ? { sessionTtlMs: opts.sessionTtlMs } : {}),
    ...(opts.sessionMaxMs ? { sessionMaxMs: opts.sessionMaxMs } : {}),
    ...(opts.limits ? { limits: opts.limits } : {}),
  });
  const app = createApp({
    auth: {
      service,
      trustProxy: opts.trustProxy === true,
      secureCookie: opts.secureCookie === true,
      remoteAddress: () => "10.0.0.1",
    },
    accounts: createAccountService(store, () => clock.t),
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, cookie?: string, headers: Record<string, string> = {}) =>
    app.request(path, { headers: { ...(cookie ? { cookie } : {}), ...headers } });
  const lastCode = () => sent.at(-1)!.code;
  /** Pede o código, confirma e devolve o cookie pronto para mandar de volta. */
  async function login(email = EMAIL): Promise<string> {
    await post("/api/auth/request", { email });
    const res = await post("/api/auth/verify", { email, code: lastCode() });
    expect(res.status).toBe(200);
    return cookieOf(res);
  }
  return { app, clock, sent, logs, store, service, post, get, lastCode, login };
}

function cookieOf(res: Response): string {
  const header = res.headers.get("set-cookie") ?? "";
  return header.split(";")[0]!;
}

describe("pedido de código", () => {
  it("gera 6 dígitos, envia para o e-mail normalizado e guarda só o hash", async () => {
    const s = setup();
    const res = await s.post("/api/auth/request", { email: "  Teste@Example.com " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.email).toBe(EMAIL);
    expect(s.sent[0]!.code).toMatch(/^\d{6}$/);
    // nada do que foi gravado contém o código
    expect([...s.store.docs.values()].join("")).not.toContain(s.sent[0]!.code);
  });

  it("recusa e-mail que não parece e-mail", async () => {
    const s = setup();
    for (const email of ["", "sem-arroba", "a@b", 12, null]) {
      const res = await s.post("/api/auth/request", { email });
      expect(res.status).toBe(400);
    }
    expect(s.sent).toHaveLength(0);
  });

  it("fora da lista: a mesma resposta, e nenhum e-mail sai", async () => {
    const s = setup({ allowed: ["dona@example.com"] });
    const inside = await s.post("/api/auth/request", { email: "DONA@example.com" });
    const outside = await s.post("/api/auth/request", { email: "outra@example.com" });
    expect(outside.status).toBe(inside.status);
    expect(await outside.text()).toBe(await inside.text());
    expect(s.sent.map((m) => m.email)).toEqual(["dona@example.com"]);
    // e o código "certo" de quem está fora não existe
    const res = await s.post("/api/auth/verify", { email: "outra@example.com", code: "000000" });
    expect(res.status).toBe(400);
  });

  it("lista vazia: qualquer e-mail pode pedir", async () => {
    const s = setup({ allowed: [] });
    await s.post("/api/auth/request", { email: "qualquer@example.com" });
    expect(s.sent).toHaveLength(1);
  });

  it("espera de 1 minuto entre pedidos do mesmo e-mail (dentro ou fora da lista)", async () => {
    const s = setup({ allowed: ["dona@example.com"] });
    for (const email of ["dona@example.com", "outra@example.com"]) {
      expect((await s.post("/api/auth/request", { email })).status).toBe(200);
      const again = await s.post("/api/auth/request", { email });
      expect(again.status).toBe(429);
      expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
    }
    s.clock.t += RESEND_WAIT_MS;
    expect((await s.post("/api/auth/request", { email: "dona@example.com" })).status).toBe(200);
    expect(s.sent).toHaveLength(2);
  });

  it("limite de pedidos por e-mail na janela", async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) {
      expect((await s.post("/api/auth/request", { email: EMAIL })).status).toBe(200);
      s.clock.t += RESEND_WAIT_MS;
    }
    expect((await s.post("/api/auth/request", { email: EMAIL })).status).toBe(429);
    s.clock.t += 15 * 60_000;
    expect((await s.post("/api/auth/request", { email: EMAIL })).status).toBe(200);
  });

  it("limite de pedidos por IP na janela", async () => {
    const s = setup();
    for (let i = 0; i < 10; i++) {
      expect((await s.post("/api/auth/request", { email: `p${i}@example.com` })).status).toBe(200);
    }
    expect((await s.post("/api/auth/request", { email: "p10@example.com" })).status).toBe(429);
    expect(s.sent).toHaveLength(10);
  });

  it("sem envio de e-mail configurado: erro claro, e o resto do app responde", async () => {
    const s = setup({ mailer: null });
    const res = await s.post("/api/auth/request", { email: EMAIL });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("Login indisponível: envio de e-mail não configurado.");
    expect((await s.get("/health")).status).toBe(200);
  });

  it("falha no envio não derruba o pedido nem muda a resposta", async () => {
    const s = setup({
      mailer: {
        async sendLoginCode() {
          throw new Error("fora do ar");
        },
      },
    });
    expect((await s.post("/api/auth/request", { email: EMAIL })).status).toBe(200);
  });
});

describe("verificação do código", () => {
  it("código certo cria a sessão e só serve uma vez", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    const code = s.lastCode();
    const res = await s.post("/api/auth/verify", { email: EMAIL, code });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: EMAIL });
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{40,};`));
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//);
    // o token não é guardado: só o hash dele
    const token = cookieOf(res).split("=")[1]!;
    expect([...s.store.docs.values()].join("")).not.toContain(token);
    // o mesmo código de novo não entra
    expect((await s.post("/api/auth/verify", { email: EMAIL, code })).status).toBe(400);
  });

  it("código errado não entra; formato errado dá 400 com mensagem", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    const wrong = s.lastCode() === "111111" ? "222222" : "111111";
    const res = await s.post("/api/auth/verify", { email: EMAIL, code: wrong });
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(((await res.json()) as { error: string }).error).toMatch(/incorreto ou vencido/);
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: "12" })).status).toBe(400);
    // o certo ainda vale depois de um erro
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(200);
  });

  it("vence em 10 minutos", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    s.clock.t += CODE_TTL_MS;
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(400);
  });

  it("um instante antes de vencer ainda vale", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    s.clock.t += CODE_TTL_MS - 1;
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(200);
  });

  it("depois de 5 tentativas erradas, nem o código certo entra (nem depois do bloqueio)", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    const wrong = s.lastCode() === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) {
      expect((await s.post("/api/auth/verify", { email: EMAIL, code: wrong })).status).toBe(400);
    }
    // agora o e-mail está bloqueado (429); passado o bloqueio, o código antigo também já morreu
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(429);
    s.clock.t += 15 * 60_000;
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(400);
  });

  it("a quinta tentativa ainda pode acertar", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    const wrong = s.lastCode() === "111111" ? "222222" : "111111";
    for (let i = 0; i < 4; i++) await s.post("/api/auth/verify", { email: EMAIL, code: wrong });
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(200);
  });

  it("um código novo substitui o anterior", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    const first = s.lastCode();
    s.clock.t += RESEND_WAIT_MS;
    await s.post("/api/auth/request", { email: EMAIL });
    if (first !== s.lastCode()) {
      expect((await s.post("/api/auth/verify", { email: EMAIL, code: first })).status).toBe(400);
    }
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(200);
  });

  it("limite de tentativas por IP", async () => {
    const s = setup();
    for (let i = 0; i < 30; i++) {
      expect((await s.post("/api/auth/verify", { email: `v${i}@example.com`, code: "123456" })).status).toBe(400);
    }
    expect((await s.post("/api/auth/verify", { email: "v30@example.com", code: "123456" })).status).toBe(429);
  });
});

describe("falhas por e-mail (atravessam a troca de código)", () => {
  const MIN = 60_000;
  const wrongFor = (code: string) => (code === "111111" ? "222222" : "111111");

  it("pedir código novo não zera: a quinta falha na janela bloqueia por 15 minutos", async () => {
    const s = setup();
    await s.post("/api/auth/request", { email: EMAIL });
    for (let i = 0; i < 4; i++) {
      expect((await s.post("/api/auth/verify", { email: EMAIL, code: wrongFor(s.lastCode()) })).status).toBe(400);
    }
    // código novo: o contador por código zera, o por e-mail não
    s.clock.t += RESEND_WAIT_MS;
    await s.post("/api/auth/request", { email: EMAIL });
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: wrongFor(s.lastCode()) })).status).toBe(400);
    // bloqueado: nem o código certo do pedido novo entra, e a resposta diz quanto esperar
    s.clock.t += RESEND_WAIT_MS;
    await s.post("/api/auth/request", { email: EMAIL });
    const locked = await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() });
    expect(locked.status).toBe(429);
    const wait = Number(locked.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(12 * 60);
    expect(wait).toBeLessThanOrEqual(15 * 60);
    expect(s.logs.join("\n")).toMatch(/t\*\*\*@example\.com bloqueado por 15 min/);
    expect(s.logs.join("\n")).not.toContain(EMAIL);
    // passado o bloqueio, um código novo entra
    s.clock.t += wait * 1000;
    await s.post("/api/auth/request", { email: EMAIL });
    expect((await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() })).status).toBe(200);
  });

  it("cada bloqueio seguinte dobra, até o teto; entrar zera tudo", async () => {
    const s = setup({ limits: { maxLockMs: 60 * MIN } });
    const failFive = async () => {
      for (let i = 0; i < 5; i++) await s.post("/api/auth/verify", { email: EMAIL, code: "000000" });
    };
    const lockSeconds = async () => Number((await s.post("/api/auth/verify", { email: EMAIL, code: "000000" })).headers.get("retry-after"));
    await failFive();
    expect(await lockSeconds()).toBe(15 * 60);
    s.clock.t += 15 * MIN;
    await failFive();
    expect(await lockSeconds()).toBe(30 * 60);
    s.clock.t += 30 * MIN;
    await failFive();
    expect(await lockSeconds()).toBe(60 * 60);
    s.clock.t += 60 * MIN;
    await failFive();
    expect(await lockSeconds()).toBe(60 * 60); // teto
    s.clock.t += 60 * MIN;
    // login bem-sucedido zera o histórico: o próximo bloqueio volta a 15 minutos
    await s.login();
    await failFive();
    expect(await lockSeconds()).toBe(15 * 60);
  });

  it("falhas espalhadas além da janela não bloqueiam", async () => {
    const s = setup();
    for (let i = 0; i < 8; i++) {
      expect((await s.post("/api/auth/verify", { email: EMAIL, code: "000000" })).status).toBe(400);
      s.clock.t += 4 * MIN; // 4 falhas por janela de 15 minutos, no máximo
    }
  });

  it("o bloqueio é igual para e-mail fora da lista: a resposta não revela quem pode entrar", async () => {
    const s = setup({ allowed: ["dona@example.com"] });
    const run = async (email: string) => {
      await s.post("/api/auth/request", { email });
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await s.post("/api/auth/verify", { email, code: "000000" })).status);
      return statuses;
    };
    const inside = await run("dona@example.com");
    const outside = await run("outra@example.com");
    expect(inside).toEqual([400, 400, 400, 400, 400, 429]);
    expect(outside).toEqual(inside);
  });

  it("o bloqueio de um e-mail não atinge outro", async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.post("/api/auth/verify", { email: "alvo@example.com", code: "000000" });
    expect((await s.post("/api/auth/verify", { email: "alvo@example.com", code: "000000" })).status).toBe(429);
    await s.login("outra@example.com");
  });
});

describe("teto global de códigos por hora", () => {
  it("acima do teto, a resposta é a mesma, nenhum e-mail sai e o registro conta", async () => {
    const s = setup({ limits: { codesPerHour: 3 } });
    const answers: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await s.post("/api/auth/request", { email: `p${i}@example.com` });
      expect(res.status).toBe(200);
      answers.push(await res.text());
    }
    expect(new Set(answers).size).toBe(1);
    expect(s.sent.map((m) => m.email)).toEqual(["p0@example.com", "p1@example.com", "p2@example.com"]);
    // uma linha só quando o teto é atingido, com o destinatário mascarado
    const capLines = s.logs.filter((l) => l.includes("teto de 3 códigos por hora"));
    expect(capLines).toHaveLength(1);
    expect(capLines[0]).toContain("p***@example.com");
    // quem ficou sem e-mail também não tem código válido
    expect((await s.post("/api/auth/verify", { email: "p3@example.com", code: "000000" })).status).toBe(400);

    // na hora seguinte volta a enviar, e o registro resume quantos ficaram sem envio
    s.clock.t += 60 * 60_000;
    expect((await s.post("/api/auth/request", { email: "p9@example.com" })).status).toBe(200);
    expect(s.sent.at(-1)!.email).toBe("p9@example.com");
    expect(s.logs.some((l) => /2 pedido\(s\) de código ficaram sem envio/.test(l))).toBe(true);
  });

  it("e-mail fora da lista não gasta o teto", async () => {
    const s = setup({ allowed: ["dona@example.com"], limits: { codesPerHour: 1 } });
    await s.post("/api/auth/request", { email: "outra@example.com" });
    await s.post("/api/auth/request", { email: "dona@example.com" });
    expect(s.sent.map((m) => m.email)).toEqual(["dona@example.com"]);
  });
});

describe("sessão", () => {
  it("me devolve o e-mail com sessão e 401 sem", async () => {
    const s = setup();
    expect((await s.get("/api/auth/me")).status).toBe(401);
    expect((await s.get("/api/auth/me", `${SESSION_COOKIE}=inventado`)).status).toBe(401);
    const cookie = await s.login();
    const res = await s.get("/api/auth/me", cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: EMAIL });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("renovação deslizante: cada uso empurra a validade; 60 dias sem uso encerram", async () => {
    const s = setup();
    const cookie = await s.login();
    // usando a cada 40 dias, passa muito dos 60 e continua valendo
    for (let i = 0; i < 4; i++) {
      s.clock.t += 40 * DAY;
      expect((await s.get("/api/auth/me", cookie)).status).toBe(200);
    }
    s.clock.t += DEFAULT_SESSION_TTL_MS - 1;
    expect((await s.get("/api/account", cookie)).status).toBe(200);
    s.clock.t += DEFAULT_SESSION_TTL_MS;
    expect((await s.get("/api/auth/me", cookie)).status).toBe(401);
  });

  it("teto absoluto: mesmo em uso, a sessão morre 1 ano depois de criada", async () => {
    const s = setup();
    const cookie = await s.login();
    // usada a cada 30 dias: segue viva até perto do teto
    let used = 0;
    while (used + 30 * DAY < DEFAULT_SESSION_MAX_MS) {
      s.clock.t += 30 * DAY;
      used += 30 * DAY;
      expect((await s.get("/api/auth/me", cookie)).status).toBe(200);
    }
    // perto do teto, o cookie não promete mais do que falta
    const res = await s.get("/api/auth/me", cookie);
    const maxAge = Number(/Max-Age=(\d+)/.exec(res.headers.get("set-cookie") ?? "")![1]);
    expect(maxAge).toBe(Math.floor((DEFAULT_SESSION_MAX_MS - used) / 1000));
    expect(maxAge).toBeLessThan(DEFAULT_SESSION_TTL_MS / 1000);
    s.clock.t += DEFAULT_SESSION_MAX_MS - used - 1;
    expect((await s.get("/api/auth/me", cookie)).status).toBe(200);
    s.clock.t += 1;
    expect((await s.get("/api/auth/me", cookie)).status).toBe(401);
  });

  it("o teto é configurável e vale também para sessão lida do disco", async () => {
    const s = setup({ sessionMaxMs: 10 * DAY });
    const cookie = await s.login();
    const first = await s.get("/api/auth/me", cookie);
    expect(first.headers.get("set-cookie")).toMatch(new RegExp(`Max-Age=${(10 * DAY) / 1000}`));
    await s.service.flush();
    s.clock.t += 9 * DAY;
    expect((await s.get("/api/auth/me", cookie)).status).toBe(200);
    s.clock.t += DAY;
    const reborn = createAuthService({ store: s.store, mailer: null, now: () => s.clock.t, sessionMaxMs: 10 * DAY });
    expect(await reborn.authenticate(cookie.split("=")[1])).toBeNull();
    expect((await s.get("/api/auth/me", cookie)).status).toBe(401);
  });

  it("a validade é configurável", async () => {
    const s = setup({ sessionTtlMs: 2 * DAY });
    const cookie = await s.login();
    s.clock.t += 2 * DAY;
    expect((await s.get("/api/auth/me", cookie)).status).toBe(401);
  });

  it("a guarda reemite o cookie quando grava a validade nova", async () => {
    const s = setup();
    const cookie = await s.login();
    expect((await s.get("/api/account", cookie)).headers.get("set-cookie")).toBeNull();
    s.clock.t += 2 * 60 * 60_000;
    expect((await s.get("/api/account", cookie)).headers.get("set-cookie")).toMatch(/Max-Age=\d+/);
  });

  it("a sessão sobrevive a um reinício (vem do armazenamento)", async () => {
    const s = setup();
    const cookie = await s.login();
    await s.service.flush();
    const again = createAuthService({ store: s.store, mailer: null, now: () => s.clock.t });
    expect(await again.authenticate(cookie.split("=")[1])).toMatchObject({ email: EMAIL });
  });

  it("sair encerra a sessão no servidor e apaga o cookie", async () => {
    const s = setup();
    const cookie = await s.login();
    const res = await s.post("/api/auth/logout", {}, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=;`));
    expect((await s.get("/api/auth/me", cookie)).status).toBe(401);
  });

  it("cookie sem Secure em http; com Secure atrás do proxy em https", async () => {
    const plain = setup();
    await plain.post("/api/auth/request", { email: EMAIL });
    const a = await plain.post("/api/auth/verify", { email: EMAIL, code: plain.lastCode() });
    expect(a.headers.get("set-cookie")).not.toMatch(/Secure/i);

    // sem TRUST_PROXY o cabeçalho do proxy não vale
    const untrusted = setup();
    await untrusted.post("/api/auth/request", { email: EMAIL });
    const b = await untrusted.post("/api/auth/verify", { email: EMAIL, code: untrusted.lastCode() }, { "x-forwarded-proto": "https" });
    expect(b.headers.get("set-cookie")).not.toMatch(/Secure/i);

    const proxied = setup({ trustProxy: true });
    await proxied.post("/api/auth/request", { email: EMAIL });
    const c = await proxied.post("/api/auth/verify", { email: EMAIL, code: proxied.lastCode() }, { "x-forwarded-proto": "https" });
    expect(c.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  it("em produção (secureCookie), Secure sempre, sem depender de X-Forwarded-Proto", async () => {
    const s = setup({ secureCookie: true });
    await s.post("/api/auth/request", { email: EMAIL });
    const res = await s.post("/api/auth/verify", { email: EMAIL, code: s.lastCode() });
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);
    const cookie = cookieOf(res);
    expect((await s.get("/api/auth/me", cookie)).headers.get("set-cookie")).toMatch(/Secure/i);
    expect((await s.post("/api/auth/logout", {}, { cookie })).headers.get("set-cookie")).toMatch(/Secure/i);
  });
});

describe("rotas de dados exigem sessão", () => {
  const DATA_ROUTES = [
    "/api/journeys?from=-21.76,-43.35&to=-21.75,-43.34",
    "/api/stops/near?at=-21.76,-43.35",
    "/api/destinations?fromStops=1",
    "/api/places/search?q=centro",
    "/api/geocode?q=halfeld",
    "/api/account",
    "/api/qualquer-coisa",
  ];

  it("401 em JSON sem sessão", async () => {
    const s = setup();
    for (const path of DATA_ROUTES) {
      const res = await s.get(path);
      expect(res.status, path).toBe(401);
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
      expect(((await res.json()) as { error: string }).error).toBe("Entre para continuar.");
    }
  });

  it("com sessão, a rota responde por si", async () => {
    const s = setup();
    const cookie = await s.login();
    // este app de teste não tem geocodificador: 503 é a resposta da própria rota, já depois da guarda
    const res = await s.get("/api/geocode?q=halfeld", cookie);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("health segue público", async () => {
    expect((await setup().get("/health")).status).toBe(200);
  });
});

describe("CSRF: pedido que muda algo precisa vir do próprio app", () => {
  it("POST sem Origin ou de outro site é recusado, com ou sem sessão", async () => {
    const s = setup();
    const cookie = await s.login();
    const body = JSON.stringify({ email: EMAIL });
    const base = { "content-type": "application/json", cookie };
    const none = await s.app.request("/api/auth/logout", { method: "POST", headers: base, body });
    expect(none.status).toBe(403);
    const other = await s.app.request("/api/auth/logout", {
      method: "POST",
      headers: { ...base, origin: "https://outro-site.example.com" },
      body,
    });
    expect(other.status).toBe(403);
    const put = await s.app.request("/api/account", {
      method: "PUT",
      headers: { ...base, origin: "https://outro-site.example.com" },
      body: JSON.stringify({ baseRev: 0, journeys: [], places: [], theme: null }),
    });
    expect(put.status).toBe(403);
    // nada disso encerrou a sessão
    expect((await s.get("/api/auth/me", cookie)).status).toBe(200);
  });

  it("pedido de código vindo de outro site também é recusado", async () => {
    const s = setup();
    const res = await s.post("/api/auth/request", { email: EMAIL }, { origin: "https://outro-site.example.com" });
    expect(res.status).toBe(403);
    expect(s.sent).toHaveLength(0);
  });

  it("aceita o Origin do endereço público quando atrás do proxy", async () => {
    const s = setup({ trustProxy: true });
    const headers = { origin: "https://busu.example.com", "x-forwarded-host": "busu.example.com", "x-forwarded-proto": "https" };
    expect((await s.post("/api/auth/request", { email: EMAIL }, headers)).status).toBe(200);
    // sem TRUST_PROXY, o cabeçalho encaminhado não vale
    const plain = setup();
    expect((await plain.post("/api/auth/request", { email: EMAIL }, headers)).status).toBe(403);
  });

  it("aceita pelo cabeçalho Host", async () => {
    const s = setup();
    const res = await s.post("/api/auth/request", { email: EMAIL }, { origin: "https://busu.example.com", host: "busu.example.com" });
    expect(res.status).toBe(200);
  });

  it("corpo que não é JSON (formulário) não passa", async () => {
    const s = setup();
    const res = await s.app.request("/api/auth/request", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: "email=teste%40example.com",
    });
    expect(res.status).toBe(400);
  });
});

describe("configuração do login (variáveis de ambiente)", () => {
  const PROD = { NODE_ENV: "production" };

  it("produção sem lista e sem AUTH_OPEN_SIGNUP: recusa subir, com mensagem clara", () => {
    for (const list of [undefined, "", " , "]) {
      const result = loginConfigFromEnv({ ...PROD, AUTH_ALLOWED_EMAILS: list });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toMatch(/recuso subir/);
        expect(result.error).toContain("AUTH_ALLOWED_EMAILS");
        expect(result.error).toContain("AUTH_OPEN_SIGNUP=1");
      }
    }
    expect(loginConfigFromEnv({ ...PROD, AUTH_OPEN_SIGNUP: "true" }).ok).toBe(false); // só "1" vale
  });

  it("produção com lista, ou com AUTH_OPEN_SIGNUP=1, sobe", () => {
    const listed = loginConfigFromEnv({ ...PROD, AUTH_ALLOWED_EMAILS: "A@example.com" });
    expect(listed).toMatchObject({ ok: true, config: { allowedEmails: ["a@example.com"], openSignup: false } });
    const open = loginConfigFromEnv({ ...PROD, AUTH_OPEN_SIGNUP: "1" });
    expect(open).toMatchObject({ ok: true, config: { allowedEmails: [], openSignup: true } });
    if (open.ok) expect(describeLoginConfig(open.config)).toContain("AUTH_OPEN_SIGNUP=1");
  });

  it("fora de produção, lista vazia continua aceita", () => {
    expect(loginConfigFromEnv({})).toMatchObject({ ok: true, config: { openSignup: true, production: false } });
  });

  it("o código só vai ao registro com AUTH_DEV_LOG_CODES=1, e nunca em produção", () => {
    // sem chave e sem a opção: não sai (o pedido de código responde 503)
    expect(loginConfigFromEnv({})).toMatchObject({ ok: true, config: { delivery: { kind: "none" } } });
    expect(loginConfigFromEnv({ NODE_ENV: "development" })).toMatchObject({ ok: true, config: { delivery: { kind: "none" } } });
    expect(loginConfigFromEnv({ AUTH_DEV_LOG_CODES: "1" })).toMatchObject({ ok: true, config: { delivery: { kind: "log" } } });
    const prod = loginConfigFromEnv({ ...PROD, AUTH_ALLOWED_EMAILS: "a@example.com", AUTH_DEV_LOG_CODES: "1" });
    expect(prod.ok).toBe(false);
    if (!prod.ok) expect(prod.error).toContain("AUTH_DEV_LOG_CODES");
    // com chave e caixa, o e-mail vence
    expect(
      loginConfigFromEnv({ AUTH_DEV_LOG_CODES: "1", HOSTINGER_MAIL_API_KEY: "k", MAIL_FROM: "busu@example.com" }),
    ).toMatchObject({ ok: true, config: { delivery: { kind: "hostinger", apiKey: "k", from: "busu@example.com" } } });
    const none = loginConfigFromEnv({ ...PROD, AUTH_ALLOWED_EMAILS: "a@example.com" });
    if (none.ok) expect(describeLoginConfig(none.config)).toMatch(/LOGIN INDISPONÍVEL/);
  });

  it("cookie Secure fixo só em produção", () => {
    expect(loginConfigFromEnv({ ...PROD, AUTH_OPEN_SIGNUP: "1" })).toMatchObject({ ok: true, config: { secureCookie: true } });
    expect(loginConfigFromEnv({})).toMatchObject({ ok: true, config: { secureCookie: false } });
  });

  it("teto de códigos por hora e validade da sessão, com padrões", () => {
    expect(loginConfigFromEnv({})).toMatchObject({
      ok: true,
      config: { codesPerHour: 30, sessionTtlMs: 60 * DAY, sessionMaxMs: 365 * DAY },
    });
    expect(
      loginConfigFromEnv({ AUTH_MAX_CODES_PER_HOUR: "5", SESSION_TTL_DAYS: "7", SESSION_MAX_DAYS: "30" }),
    ).toMatchObject({ ok: true, config: { codesPerHour: 5, sessionTtlMs: 7 * DAY, sessionMaxMs: 30 * DAY } });
    for (const bad of ["0", "-3", "abc", ""]) {
      expect(loginConfigFromEnv({ AUTH_MAX_CODES_PER_HOUR: bad, SESSION_MAX_DAYS: bad })).toMatchObject({
        ok: true,
        config: { codesPerHour: 30, sessionMaxMs: 365 * DAY },
      });
    }
  });
});

describe("peças", () => {
  it("normalizeEmail e parseAllowedEmails", () => {
    expect(normalizeEmail(" A@Example.COM ")).toBe("a@example.com");
    expect(normalizeEmail("a b@example.com")).toBeNull();
    expect(parseAllowedEmails(" A@example.com, ,b@Example.com ")).toEqual(["a@example.com", "b@example.com"]);
    expect(parseAllowedEmails(undefined)).toEqual([]);
  });

  it("código e token aleatórios; comparação que não depende de onde difere", () => {
    const codes = new Set(Array.from({ length: 200 }, randomCode));
    for (const c of codes) expect(c).toMatch(/^\d{6}$/);
    expect(codes.size).toBeGreaterThan(190);
    expect(randomToken()).not.toBe(randomToken());
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });
});
