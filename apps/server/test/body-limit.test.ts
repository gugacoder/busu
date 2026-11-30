import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { createAccountService } from "../src/account/route.ts";
import { createApp } from "../src/app.ts";
import { createAuthService } from "../src/auth/service.ts";
import { createMemoryDocStore } from "../src/auth/store.ts";
import { ACCOUNT_BODY_LIMIT, AUTH_BODY_LIMIT, DEFAULT_BODY_LIMIT } from "../src/body-limit.ts";
import { cookiesOf, everyoneIn } from "./helpers.ts";

const ORIGIN = "http://localhost";

function setup() {
  const store = createMemoryDocStore();
  const sent: string[] = [];
  const service = createAuthService({
    store,
    mailer: {
      async sendLoginCode(_email, code) {
        sent.push(code);
      },
    },
    log: () => undefined,
  });
  const app = createApp({ auth: { service, access: everyoneIn, remoteAddress: () => "10.0.0.1" }, accounts: createAccountService(store) });
  const send = (method: string, path: string, body: string, headers: Record<string, string> = {}) =>
    app.request(path, { method, headers: { "content-type": "application/json", origin: ORIGIN, ...headers }, body });
  async function login(): Promise<string> {
    const asked = await send("POST", "/api/auth/request", JSON.stringify({ email: "teste@example.com" }));
    const res = await send("POST", "/api/auth/verify", JSON.stringify({ email: "teste@example.com", code: sent.at(-1) }), {
      cookie: cookiesOf(asked)[0]!,
    });
    return cookiesOf(res)[0]!;
  }
  return { app, send, login, sent };
}

/** Um JSON válido com `size` bytes, para o limite ser a única razão de recusa. */
function jsonOfSize(size: number, base: Record<string, unknown> = { email: "teste@example.com" }): string {
  const head = JSON.stringify({ ...base, pad: "" });
  return head.replace('"pad":""', `"pad":"${"x".repeat(size - head.length)}"`);
}

/** Corpo em pedaços, sem `Content-Length`: o tamanho só aparece lendo. */
function streamOf(total: number, chunk = 1024): ReadableStream<Uint8Array> {
  let left = total;
  return new ReadableStream({
    pull(controller) {
      if (left <= 0) return controller.close();
      const n = Math.min(chunk, left);
      left -= n;
      controller.enqueue(new TextEncoder().encode("x".repeat(n)));
    },
  });
}

async function expect413(res: Response) {
  expect(res.status).toBe(413);
  expect(res.headers.get("content-type")).toMatch(/application\/json/);
  expect(((await res.json()) as { error: string }).error).toMatch(/grande demais|Dados demais/);
}

describe("limite de tamanho do corpo em /api/*", () => {
  it("login: acima de 4 KB dá 413 em JSON; no limite passa", async () => {
    const s = setup();
    await expect413(await s.send("POST", "/api/auth/request", jsonOfSize(AUTH_BODY_LIMIT + 1)));
    expect(s.sent).toHaveLength(0);
    const ok = await s.send("POST", "/api/auth/request", jsonOfSize(AUTH_BODY_LIMIT));
    expect(ok.status).toBe(200);
    expect(s.sent).toHaveLength(1);
  });

  it("vem antes da guarda de CSRF: corpo grande sem Origin dá 413, não 403", async () => {
    const s = setup();
    const res = await s.app.request("/api/auth/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: jsonOfSize(AUTH_BODY_LIMIT * 4),
    });
    await expect413(res);
  });

  it("sem Content-Length (corpo em stream): para de ler ao passar do limite", async () => {
    const s = setup();
    let pulled = 0;
    const big = streamOf(10 * 1024 * 1024);
    const reader = big.getReader();
    const counted = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        pulled += value.length;
        controller.enqueue(value);
      },
    });
    const req = new Request("http://localhost/api/auth/request", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: counted,
      duplex: "half",
    } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    await expect413(await s.app.request(req));
    // leu só um pouco além do limite, nunca os 10 MB
    expect(pulled).toBeLessThan(AUTH_BODY_LIMIT + 64 * 1024);
  });

  it("com Transfer-Encoding: chunked, conta os bytes que chegam", async () => {
    const s = setup();
    const req = new Request("http://localhost/api/auth/request", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "transfer-encoding": "chunked" },
      body: streamOf(AUTH_BODY_LIMIT * 3),
      duplex: "half",
    } as RequestInit);
    await expect413(await s.app.request(req));
  });

  it("conta: até 128 KB passa à rota; acima, 413 antes de ler", async () => {
    const s = setup();
    const cookie = await s.login();
    expect(ACCOUNT_BODY_LIMIT).toBe(128 * 1024);
    const data = { baseRev: 0, journeys: [], places: [], theme: null };
    const ok = await s.send("PUT", "/api/account", jsonOfSize(ACCOUNT_BODY_LIMIT, data), { cookie });
    expect(ok.status).toBe(200);
    const big = await s.send("PUT", "/api/account", jsonOfSize(ACCOUNT_BODY_LIMIT + 1, { ...data, baseRev: 1 }), { cookie });
    await expect413(big);
    expect(((await (await s.app.request("/api/account", { headers: { cookie } })).json()) as { rev: number }).rev).toBe(1);
  });

  it("o resto de /api/* tem um teto pequeno, mesmo sem login", async () => {
    const s = setup();
    await expect413(await s.send("POST", "/api/qualquer-coisa", "x".repeat(DEFAULT_BODY_LIMIT + 1)));
    // no limite, segue para a guarda de sessão
    expect((await s.send("POST", "/api/qualquer-coisa", "x".repeat(DEFAULT_BODY_LIMIT))).status).toBe(401);
  });

  it("vale também no app sem login (rotas de dados)", async () => {
    await expect413(
      await createApp().request("/api/journeys", { method: "POST", body: "x".repeat(DEFAULT_BODY_LIMIT + 1) }),
    );
  });
});

describe("limite de corpo pelo servidor Node de verdade (corpo em pedaços, sem Content-Length)", () => {
  let server: ServerType | null = null;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  it("responde 413 sem esperar o corpo inteiro", async () => {
    const s = setup();
    const port = await new Promise<number>((resolve) => {
      server = serve({ fetch: s.app.fetch, port: 0, hostname: "127.0.0.1" }, (info) => resolve(info.port));
    });
    expect(port).toBe((server!.address() as AddressInfo).port);
    const status = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/api/auth/request",
          headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}`, "transfer-encoding": "chunked" },
        },
        (res) => {
          let body = "";
          res.on("data", (c: Buffer) => (body += c.toString("utf8")));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on("error", reject);
      // manda pedaços até a resposta chegar (ou 2 MB), sem nunca dizer o tamanho total
      let sentBytes = 0;
      const pump = () => {
        while (sentBytes < 2 * 1024 * 1024 && !req.destroyed) {
          sentBytes += 1024;
          if (!req.write("x".repeat(1024))) return void req.once("drain", pump);
        }
        req.end();
      };
      pump();
    });
    expect(status.status).toBe(413);
    expect(JSON.parse(status.body)).toEqual({ error: "Pedido grande demais." });
    expect(s.sent).toHaveLength(0);
  });
});
