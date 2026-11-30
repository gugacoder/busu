import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAccountService, parseAccountPut } from "../src/account/route.ts";
import { createApp } from "../src/app.ts";
import { createFileDocStore, DISK_BLOCK, REMEASURE_BEFORE_REFUSAL_MS, REMEASURE_MS } from "../src/auth/file-store.ts";
import { createAuthService } from "../src/auth/service.ts";
import { createMemoryDocStore, type DocStore, StorageFullError } from "../src/auth/store.ts";
import { deleteAccount } from "../src/tools/delete-account.ts";
import { ACCOUNT_BODY_LIMIT } from "../src/body-limit.ts";
import { cookiesOf, everyoneIn } from "./helpers.ts";

const ORIGIN = "http://localhost";

const journey = (id: string, nickname = "Descendo") => ({
  id,
  nickname,
  origin: { name: "Rua do Exemplo, 100", lat: -21.76, lng: -43.35, stopIds: [] },
  destination: { name: "Centro", lat: -21.75, lng: -43.34 },
  destinationRadiusM: 300,
  myLines: ["151"],
  originRadiusM: 250,
});
const place = (name: string) => ({ name, lat: -21.7, lng: -43.3 });

function setup(store: DocStore = createMemoryDocStore()) {
  const sent: string[] = [];
  const service = createAuthService({
    store,
    mailer: {
      async sendLoginCode(_email, code) {
        sent.push(code);
      },
    },
  });
  const app = createApp({ auth: { service, access: everyoneIn, remoteAddress: () => "10.0.0.1" }, accounts: createAccountService(store) });
  const send = (method: string, path: string, body: unknown, cookie?: string) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  async function login(email: string): Promise<string> {
    const asked = await send("POST", "/api/auth/request", { email });
    const res = await send("POST", "/api/auth/verify", { email, code: sent.at(-1) }, cookiesOf(asked)[0]);
    return cookiesOf(res)[0]!;
  }
  const read = async (cookie: string) => (await app.request("/api/account", { headers: { cookie } })).json() as Promise<Record<string, unknown>>;
  return { app, send, login, read };
}

describe("dados por conta", () => {
  it("conta nova nasce vazia, sem tema escolhido", async () => {
    const s = setup();
    const cookie = await s.login("a@example.com");
    expect(await s.read(cookie)).toEqual({ email: "a@example.com", rev: 0, updatedAt: null, journeys: [], places: [], theme: null });
  });

  it("grava e lê de volta; o rev sobe", async () => {
    const s = setup();
    const cookie = await s.login("a@example.com");
    const res = await s.send("PUT", "/api/account", { baseRev: 0, journeys: [journey("j1")], places: [place("Casa")], theme: "dark" }, cookie);
    expect(res.status).toBe(200);
    const back = await s.read(cookie);
    expect(back).toMatchObject({ rev: 1, journeys: [journey("j1")], places: [place("Casa")], theme: "dark" });
    expect(typeof back["updatedAt"]).toBe("string");
  });

  it("cada conta vê só o que é dela", async () => {
    const s = setup();
    const a = await s.login("a@example.com");
    const b = await s.login("b@example.com");
    await s.send("PUT", "/api/account", { baseRev: 0, journeys: [journey("j1")], places: [], theme: null }, a);
    expect((await s.read(b))["journeys"]).toEqual([]);
    expect((await s.read(a))["journeys"]).toHaveLength(1);
  });

  it("gravação baseada num rev velho dá 409 com o estado atual, sem mexer", async () => {
    const s = setup();
    const cookie = await s.login("a@example.com");
    await s.send("PUT", "/api/account", { baseRev: 0, journeys: [], places: [place("Casa")], theme: null }, cookie);
    const res = await s.send("PUT", "/api/account", { baseRev: 0, journeys: [], places: [place("Trabalho")], theme: null }, cookie);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { account: { rev: number; places: unknown[] } };
    expect(body.account.rev).toBe(1);
    expect(body.account.places).toEqual([place("Casa")]);
    expect((await s.read(cookie))["places"]).toEqual([place("Casa")]);
  });

  it("recusa dado fora do formato, com mensagem", async () => {
    const s = setup();
    const cookie = await s.login("a@example.com");
    const ok = { baseRev: 0, journeys: [], places: [], theme: null };
    const bad: unknown[] = [
      { ...ok, baseRev: "0" },
      { ...ok, theme: "roxo" },
      { ...ok, places: [{ name: "", lat: 0, lng: 0 }] },
      { ...ok, places: [{ name: "Casa", lat: 200, lng: 0 }] },
      { ...ok, journeys: [{ id: "j1" }] },
      { ...ok, journeys: "nenhum" },
      [],
    ];
    for (const body of bad) {
      const res = await s.send("PUT", "/api/account", body, cookie);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(typeof ((await res.json()) as { error: unknown }).error).toBe("string");
    }
    expect((await s.read(cookie))["rev"]).toBe(0);
  });

  it("campo que não é do contrato não é guardado", () => {
    const parsed = parseAccountPut({ baseRev: 0, journeys: [{ ...journey("j1"), extra: 1 }], places: [{ ...place("Casa"), extra: 1 }], theme: "auto" });
    expect(parsed).toEqual({ ok: true, value: { baseRev: 0, journeys: [journey("j1")], places: [place("Casa")], theme: "auto" } });
  });

  it("sem sessão: 401, e nada é gravado", async () => {
    const s = setup();
    const res = await s.send("PUT", "/api/account", { baseRev: 0, journeys: [], places: [], theme: null });
    expect(res.status).toBe(401);
  });
});

describe("armazenamento em disco", () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it("grava inteiro (sem sobra de arquivo temporário) e outro processo lê", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    const s = setup(createFileDocStore(dir));
    const cookie = await s.login("a@example.com");
    // gravações seguidas, sem esperar uma pela outra
    await Promise.all([
      s.send("PUT", "/api/account", { baseRev: 0, journeys: [journey("j1")], places: [], theme: null }, cookie),
      s.send("PUT", "/api/account", { baseRev: 0, journeys: [journey("j2")], places: [], theme: null }, cookie),
    ]);
    const names = await readdir(dir);
    expect(names.filter((n) => n.endsWith(".tmp"))).toEqual([]);
    expect(names.some((n) => n.startsWith("account-"))).toBe(true);
    expect(names).toContain("sessions.json");
    // o e-mail não vira nome de arquivo, e o cookie não está no disco
    expect(names.join(" ")).not.toContain("example.com");
    const sessions = await readFile(join(dir, "sessions.json"), "utf8");
    expect(sessions).not.toContain(cookie.split("=")[1]!);

    // "reinício": serviços novos sobre a mesma pasta
    const again = setup(createFileDocStore(dir));
    const back = await again.read(cookie);
    expect(back["rev"]).toBe(1); // só uma das duas gravações concorrentes venceu
    expect(back["journeys"]).toHaveLength(1);
  });

  it("documento ausente ou estragado é como vazio", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    const store = createFileDocStore(dir);
    expect(await store.read("nada")).toBeUndefined();
    await store.write("x/../y", { a: 1 });
    expect(await store.read("x/../y")).toEqual({ a: 1 });
    expect(await readdir(dir)).toEqual(["x_.._y.json"]);
  });

  it("no teto da pasta: crescer falha sem dano, ler e reduzir funcionam, e as sessões seguem gravando", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    const logs: string[] = [];
    const store = createFileDocStore(dir, { maxBytes: 3 * DISK_BLOCK, alwaysWrite: ["sessions"], log: (l) => logs.push(l) });
    const s = setup(store);
    const cookie = await s.login("a@example.com"); // sessions.json: 1 bloco
    const put = (baseRev: number, n: number) =>
      s.send(
        "PUT",
        "/api/account",
        { baseRev, journeys: [], places: Array.from({ length: n }, (_, i) => place(`Lugar ${i}`)), theme: null },
        cookie,
      );
    expect((await put(0, 120)).status).toBe(200); // 2 blocos: no teto
    const big = await put(1, 200);
    expect(big.status).toBe(507);
    expect(((await big.json()) as { error: string }).error).toMatch(/continua lá/);
    const kept = await s.read(cookie);
    expect([kept["rev"], (kept["places"] as unknown[]).length]).toEqual([1, 120]);
    await s.login("b@example.com"); // entrar funciona no teto
    expect((await put(1, 119)).status).toBe(200); // reduzir
    expect((await put(2, 1)).status).toBe(200); // reduzir um bloco inteiro abre espaço
    expect((await put(3, 120)).status).toBe(200);
    expect(logs.filter((l) => l.includes("gravação recusada"))).toHaveLength(1);
    expect(logs.filter((l) => l.includes("perto do teto"))).toHaveLength(1);
    expect(logs.join("")).not.toContain("example.com");
    expect((await readdir(dir)).filter((n) => n.endsWith(".tmp"))).toEqual([]);

    // as sessões gravam mesmo acima do teto
    await store.write("sessions", { x: "y".repeat(5 * DISK_BLOCK) });
    expect(await store.read("sessions")).toEqual({ x: "y".repeat(5 * DISK_BLOCK) });
  });

  it("gravações paralelas de contas diferentes não passam do teto, nem depois de reiniciar", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    const folder = dir;
    const open = () => createFileDocStore(folder, { maxBytes: 4 * DISK_BLOCK, log: () => undefined });
    const store = open();
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => store.write(`account-${i}`, { i })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4);
    expect(await readdir(dir)).toHaveLength(4);
    await expect(open().write("account-nova", {})).rejects.toBeInstanceOf(StorageFullError);
  });
});

describe("custo e tamanho das gravações", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  it("crescer e encolher não mede a pasta a cada vez, e o total continua certo", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    let t = 0;
    let measures = 0;
    const store = createFileDocStore(dir, { maxBytes: 5 * DISK_BLOCK, now: () => t, onMeasure: () => measures++, log: () => undefined });
    const blocks = (n: number) => ({ x: "y".repeat((n - 1) * DISK_BLOCK + 100) });
    await store.write("a", blocks(1));
    for (let i = 0; i < 20; i++) await store.write("b", blocks(i % 2 === 0 ? 3 : 1)); // termina em 1
    expect(measures).toBe(1);
    await store.write("b", blocks(4)); // 1 + 4: exatamente no teto
    await expect(store.write("c", blocks(1))).rejects.toBeInstanceOf(StorageFullError);
    expect(measures).toBe(1);
    await store.write("c", blocks(1), { force: true }); // forçada também conta
    await store.write("b", blocks(3));
    await expect(store.write("d", blocks(1))).rejects.toBeInstanceOf(StorageFullError);
    t += REMEASURE_MS;
    await store.write("b", blocks(2));
    await store.write("d", blocks(1)); // a medida nova bate com o total: 1 + 2 + 1 + 1
    expect(measures).toBe(2);
    await expect(store.write("e", blocks(1))).rejects.toBeInstanceOf(StorageFullError);
  });

  it("um arquivo apagado à mão devolve o espaço: a pasta é medida de novo antes de recusar", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    let t = 0;
    const store = createFileDocStore(dir, { maxBytes: 2 * DISK_BLOCK, now: () => t, log: () => undefined });
    await store.write("a", 1);
    await store.write("b", 1);
    await rm(join(dir, "a.json"));
    await expect(store.write("c", 1)).rejects.toBeInstanceOf(StorageFullError);
    t += REMEASURE_BEFORE_REFUSAL_MS;
    await store.write("c", 1);
    expect((await readdir(dir)).sort()).toEqual(["b.json", "c.json"]);
  });

  it("stopIds só aceita inteiros seguros e não negativos", () => {
    const put = (stopIds: unknown[]) => {
      const j = journey("j1");
      return parseAccountPut({ baseRev: 0, journeys: [{ ...j, origin: { ...j.origin, stopIds } }], places: [], theme: null }).ok;
    };
    expect(put([0, 123, Number.MAX_SAFE_INTEGER])).toBe(true);
    for (const bad of [1e20, -1, 1.5, "1", null]) expect(put([bad])).toBe(false);
  });

  it("um corpo que cabe, mas cresce ao ser gravado, recebe 413 e nada muda", async () => {
    const s = setup();
    const cookie = await s.login("a@example.com");
    // cada "1e20" vira "100000000000000000000" no JSON gravado
    const item = JSON.stringify({ ...journey("j"), nickname: "n".repeat(60), destinationRadiusM: 0 }).replace('"destinationRadiusM":0', '"destinationRadiusM":1e20');
    const fill = (n: number, lines: number) =>
      `{"baseRev":0,"places":[],"theme":null,"journeys":[${Array.from({ length: n }, () =>
        item.replace('["151"]', JSON.stringify(Array.from({ length: lines }, () => "x".repeat(40)))),
      ).join(",")}]}`;
    let body = "";
    for (let n = 1; n <= 50 && !body; n++) {
      for (let lines = 1; lines <= 200; lines++) {
        const text = fill(n, lines);
        if (text.length > ACCOUNT_BODY_LIMIT) break;
        if (JSON.stringify(JSON.parse(text)).length > ACCOUNT_BODY_LIMIT) {
          body = text;
          break;
        }
      }
    }
    expect(body).not.toBe("");
    expect(parseAccountPut(JSON.parse(body)).ok).toBe(true);
    const res = await s.app.request("/api/account", {
      method: "PUT",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie },
      body,
    });
    expect(res.status).toBe(413);
    expect((await s.read(cookie))["rev"]).toBe(0);
  });

  it("20 gravações por minuto por conta; ler e as outras contas seguem", async () => {
    const s = setup();
    const a = await s.login("a@example.com");
    const b = await s.login("b@example.com");
    const put = (cookie: string, baseRev: number) =>
      s.send("PUT", "/api/account", { baseRev, journeys: [], places: [place(`L${baseRev}`)], theme: null }, cookie);
    for (let i = 0; i < 20; i++) expect((await put(a, i)).status).toBe(200);
    const limited = await put(a, 20);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await s.read(a))["rev"]).toBe(20);
    expect((await put(b, 0)).status).toBe(200);
  });
});

describe("exclusão manual de uma conta", () => {
  it("com o servidor parado: somem o arquivo e as sessões dela; as outras contas seguem iguais", async () => {
    const dir = await mkdtemp(join(tmpdir(), "busu-data-"));
    try {
      const s = setup(createFileDocStore(dir));
      const gone = await s.login("a@example.com");
      const kept = await s.login("b@example.com");
      for (const cookie of [gone, kept]) {
        await s.send("PUT", "/api/account", { baseRev: 0, journeys: [], places: [place("Casa")], theme: null }, cookie);
      }
      await writeFile(join(dir, "sessions.json.1.2.tmp"), "resto");
      expect(await deleteAccount(dir, " A@example.com ")).toEqual({ files: 2, sessions: 1, access: false });
      expect(await deleteAccount(dir, "a@example.com")).toEqual({ files: 0, sessions: 0, access: false });
      const files = await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")));
      expect(files).toHaveLength(2);
      expect(files.join("")).not.toContain("a@example.com");

      const again = setup(createFileDocStore(dir)); // o servidor sobe de novo
      expect(await again.read(gone)).toEqual({ error: "Entre para continuar." });
      expect((await again.read(kept))["places"]).toEqual([place("Casa")]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("tamanho de uma conta", () => {
  it("uma conta grande de verdade (200 trajetos com 8 linhas e 8 pontos, 200 lugares) cabe nos 128 KB", () => {
    const journeys = Array.from({ length: 200 }, (_, i) => ({
      ...journey(`2f1c7a9e-0000-4000-8000-${String(i).padStart(12, "0")}`, `Trajeto número ${i}`),
      origin: { ...place(`Rua do Exemplo Comprido, ${i}`), lat: -21.7612345, lng: -43.3498765, stopIds: Array.from({ length: 8 }, (_, n) => 28_325_000 + n) },
      myLines: Array.from({ length: 8 }, (_, n) => String(100 + n)),
    }));
    const places = Array.from({ length: 200 }, (_, i) => ({ ...place(`Lugar guardado ${i}`), lat: -21.7612345, lng: -43.3498765 }));
    const body = JSON.stringify({ baseRev: 12, journeys, places, theme: "dark" });
    expect(parseAccountPut(JSON.parse(body)).ok).toBe(true);
    const size = Buffer.byteLength(body);
    expect(size).toBeGreaterThan(80 * 1024); // o teste mede algo grande
    expect(size).toBeLessThan(ACCOUNT_BODY_LIMIT);
  });
});
