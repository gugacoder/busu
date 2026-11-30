/** Vagas, prazos e limites por conta nas fontes externas (sempre falsas), e pontos que o índice não conhece. */

import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import type { AuthService } from "../src/auth/service.ts";
import { createBoundedStore, createSplitStore } from "../src/cache/bounded-store.ts";
import type { CacheStore } from "../src/cache/cache-store.ts";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { createDiskStore } from "../src/cache/disk-store.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import type { JourneyResponse } from "../src/journeys/contract.ts";
import { createJourneyService, MAX_BACKLOG_PER_OWNER } from "../src/journeys/service.ts";
import { createStopIndex } from "../src/journeys/stop-index.ts";
import { SourceBusyError } from "../src/source/busy.ts";
import { createCallQueue } from "../src/source/call-queue.ts";
import { createMobilibusRawApi } from "../src/source/mobilibus/api.ts";
import { createMobilibusHttp } from "../src/source/mobilibus/http-client.ts";
import { createDurableRule, createMobilibusSource } from "../src/source/mobilibus/source.ts";
import { createPhotonHttp } from "../src/source/photon/http-client.ts";
import { createPhotonGeocoder } from "../src/source/photon/source.ts";
import { createFixtureFetch, everyoneIn, jsonResponse } from "./helpers.ts";
import { CENTRO, DEP_FILGUEIRAS_2124, departuresFixture, FILGUEIRAS_STOP, tripDetailsFileMap } from "./journeys-fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const TO = { lat: -21.76, lng: -43.35 };

/** A sessão é o próprio cookie: aqui só interessa de que conta é o pedido. */
const fakeAuth = {
  authenticate: async (token: string | undefined) =>
    token ? { email: `${token}@example.com`, renewed: false, expiresInMs: 1000 } : null,
} as unknown as AuthService;

/** O servidor inteiro sobre fontes falsas que levam `latencyMs` (ou nunca respondem, com `hang`). */
function setup(options: { latencyMs?: number; hang?: boolean; store?: CacheStore } = {}) {
  const calls: string[] = [];
  const state = { hang: options.hang === true, fail: false };
  const answer = async (id: string, body: unknown, signal: AbortSignal | null | undefined) => {
    calls.push(id);
    if (state.hang) {
      await new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    await sleep(options.latencyMs ?? 300);
    return state.fail ? jsonResponse({}, 500) : jsonResponse(body);
  };
  const index = createStopIndex();
  const source = createMobilibusSource({
    api: createMobilibusRawApi(
      createMobilibusHttp({
        fetch: (url, init) =>
          answer(new URL(url).searchParams.get("stop_id") ?? "?", { stopName: "Ponto", time: Date.now(), trips: [] }, init?.signal),
      }),
    ),
    cache: createCachedLoader({ store: options.store ?? createMemoryStore() }),
  });
  const journeys = createJourneyService({ source, index });
  const geocoder = createPhotonGeocoder({
    http: createPhotonHttp({
      fetch: (url, init) => answer(new URL(url).searchParams.get("q") ?? "?", { features: [] }, init?.signal),
    }),
  });
  const app = createApp({ journeys, geocoder, auth: { service: fakeAuth, access: everyoneIn } });
  const get = async (account: string, path: string) => {
    const startedAt = Date.now();
    const res = await app.request(path, { headers: { cookie: `busu_session=${account}` } });
    return { status: res.status, took: Date.now() - startedAt, body: (await res.json()) as Record<string, unknown>, headers: res.headers };
  };
  const journey = (account: string, stops: number[]) =>
    get(account, `/api/journeys?fromStops=${stops.join(",")}&to=${TO.lat},${TO.lng}`);
  const geocode = (account: string, q: string) => get(account, `/api/geocode?q=${q}`);
  return { calls, state, journeys, geocoder, journey, geocode };
}

const stopsFrom = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i);

describe("uma conta não deixa os horários indisponíveis para as outras", () => {
  it("120 pedidos paralelos de uma conta: a outra conta faz a sua chamada e recebe em segundos", async () => {
    const s = setup();
    const attack = Array.from({ length: 120 }, (_, i) => s.journey("atacante", stopsFrom(1000 + i * 30, 30)));
    await advance(1);
    const legit = s.journey("pessoa", [7]);
    let done = false;
    void legit.then(() => (done = true));
    await advance(5_000);
    expect(done).toBe(true);
    const res = await legit;
    expect(res.status).toBe(200);
    expect((res.body as unknown as JourneyResponse).completeness.complete).toBe(true);
    await advance(8_000);
    const statuses = (await Promise.all(attack)).map((r) => r.status);
    expect(statuses.filter((x) => x === 429)).toHaveLength(110); // 10 ao mesmo tempo
    for (const r of await Promise.all(attack)) expect(r.took).toBeLessThanOrEqual(12_100);
  });

  it("quem quer o mesmo ponto não herda a espera pela vaga da outra conta", async () => {
    const s = setup();
    const others = stopsFrom(1, 10).map((id) => s.journey("atacante", [id]));
    await advance(1);
    const legit = s.journey("pessoa", [10]); // o último da fila do atacante
    await advance(2_000);
    expect(s.calls.slice(0, 2)).toEqual(["1", "10"]);
    expect((await legit).status).toBe(200);
    await advance(15_000);
    await Promise.all(others);
    expect(s.calls.filter((id) => id === "10")).toHaveLength(1); // e a chamada foi uma só
  });

  it("fonte parada: 1 chamada por conta e 10 no total; quem não coube falha na hora; as vagas voltam", async () => {
    const s = setup({ hang: true });
    const first = stopsFrom(1, 10).map((n) => s.journey(`c${n}`, [n]));
    const more = s.journey("c1", [500]); // mesma conta: espera a própria vaga
    await advance(1);
    const extra = await s.journey("c11", [11]);
    expect(extra.status).toBe(503);
    expect(extra.took).toBe(0);
    expect(extra.body["error"]).toMatch(/ocupados/);
    expect(extra.headers.get("retry-after")).toBe("10");
    expect(s.calls).toEqual(["1"]);

    await advance(12_000);
    for (const r of await Promise.all([...first, more])) {
      expect(r.status).toBe(503);
      expect(r.took).toBe(12_000);
    }
    // quem venceu antes de começar saiu da fila: só o segundo plano (1 por vez) ainda tenta
    s.state.hang = false;
    await advance(4_500); // a chamada presa acaba nos 15 s dela
    const again = s.journey("c11", [11]);
    await advance(4_000);
    expect((await again).status).toBe(200);
  });

  it("depois de um erro da fonte a vaga volta", async () => {
    const s = setup();
    s.state.fail = true;
    const failed = s.journey("a", [1]);
    await advance(2_000);
    expect((await failed).status).toBe(200); // falha da base: 200 com failedStops, como antes
    s.state.fail = false;
    const ok = s.journey("a", [2]);
    await advance(2_000);
    expect(((await ok).body as unknown as JourneyResponse).completeness.failedStops).toEqual([]);
  });

  it("dados em cache respondem na hora com a fila cheia, e os vencidos também", async () => {
    const s = setup();
    const seed = s.journey("a", [1]);
    await advance(2_000);
    await seed;
    s.state.hang = true;
    const busy = stopsFrom(10, 10).map((n) => s.journey(`c${n}`, [n]));
    await advance(1);
    const fresh = await s.journey("z", [1]);
    expect([fresh.status, fresh.took]).toEqual([200, 0]);
    await advance(11_000);
    await advance(12_000); // passou dos 20 s: venceu
    await Promise.all(busy);
    const again = stopsFrom(30, 10).map((n) => s.journey(`d${n}`, [n]));
    await advance(1);
    const old = await s.journey("z", [1]);
    expect(old.status).toBe(200);
    expect(old.took).toBeLessThan(100);
    expect((old.body as unknown as JourneyResponse).boarding.candidates[0]?.live).toBe("ok");
    await advance(13_000);
    await Promise.all(again);
  });

  it("conta com 12 trajetos, 5 por vez como o app faz: nenhum erro, e todos com dados", async () => {
    const s = setup();
    for (let round = 0; round < 3; round++) {
      const jobs = stopsFrom(1, 12);
      const results: number[] = [];
      const worker = async () => {
        for (let id = jobs.shift(); id !== undefined; id = jobs.shift()) results.push((await s.journey("a", [id])).status);
      };
      const all = Promise.all(Array.from({ length: 5 }, worker));
      await advance(30_000);
      await all;
      expect(results).toEqual(Array(12).fill(200));
    }
  });

  it("conta com 12 trajetos de 4 pontos e cache frio: só 200 ou 503, e em poucas rodadas todos ficam completos", async () => {
    const s = setup();
    const done = new Set<number>();
    for (let round = 0; round < 6 && done.size < 12; round++) {
      const jobs = stopsFrom(0, 12);
      const worker = async () => {
        for (let n = jobs.shift(); n !== undefined; n = jobs.shift()) {
          const r = await s.journey("a", stopsFrom(100 + n * 4, 4));
          expect([200, 503]).toContain(r.status);
          if (r.status === 200 && (r.body as unknown as JourneyResponse).completeness.complete) done.add(n);
        }
      };
      const all = Promise.all(Array.from({ length: 5 }, worker));
      await advance(45_000);
      await all;
    }
    expect(done.size).toBe(12);
  });

  it("60 pedidos por minuto por conta; outra conta não é afetada, e a janela renova", async () => {
    const s = setup();
    const seed = s.journey("a", [1]);
    await advance(400);
    await seed;
    for (let i = 1; i < 60; i++) expect((await s.journey("a", [1])).status).toBe(200);
    const over = await s.journey("a", [1]);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await s.journey("b", [1])).status).toBe(200);
    await advance(60_000);
    const later = s.journey("a", [1]);
    await advance(2_000);
    expect((await later).status).toBe(200);
  });

  it("segundo plano: 1 vaga, revezando entre as contas, com teto por conta", async () => {
    const pending = { now: 0, max: 0 };
    const order: number[] = [];
    const journeys = createJourneyService({
      index: createStopIndex(),
      source: {
        departures: async (stopId: number, context: { owner?: string }) => {
          if (context.owner !== "(segundo plano)") throw new SourceBusyError("full");
          pending.now += 1;
          pending.max = Math.max(pending.max, pending.now);
          await sleep(100);
          pending.now -= 1;
          order.push(stopId);
          throw new Error("tanto faz");
        },
      } as never,
    });
    const ask = (owner: string, first: number) =>
      expect(
        journeys.plan({ from: null, fromStops: stopsFrom(first, 30), to: TO, fromRadiusM: 400, toRadiusM: 400 }, owner),
      ).rejects.toBeInstanceOf(SourceBusyError);
    await Promise.all([ask("a", 100), ask("a", 200), ask("a", 300), ask("b", 900)]);
    await advance(60_000);
    await journeys.idle();
    expect(pending.max).toBe(1);
    const ofB = order.filter((id) => id >= 900);
    expect(ofB).toHaveLength(30); // "a" encheu a parte dela, não a de "b"
    expect(order.length - ofB.length).toBeGreaterThanOrEqual(MAX_BACKLOG_PER_OWNER);
    expect(order.length - ofB.length).toBeLessThanOrEqual(MAX_BACKLOG_PER_OWNER + 1);
    expect(order.slice(1, 21).filter((id) => id >= 900)).toHaveLength(10); // uma de cada, por vez
  });

  it("segundo plano pela fila de verdade não ocupa as vagas das contas", async () => {
    const s = setup();
    // 30 pontos não cabem em 12 s: o resto fica para o segundo plano
    const big = s.journey("a", stopsFrom(1, 30));
    await advance(12_100);
    const first = (await big).body as unknown as JourneyResponse;
    expect(first.completeness.pendingStops.length).toBeGreaterThan(10);
    const legit = s.journey("b", [999]);
    await advance(4_000);
    expect((await legit).took).toBeLessThan(4_000);
    await advance(60_000);
    await s.journeys.idle();
    expect(s.calls).toHaveLength(31);
  });
});

describe("chamada compartilhada e fila", () => {
  it("cancelar uma espera não derruba quem divide a chamada; sem ninguém, ela sai da fila", async () => {
    const queue = createCallQueue({ minPauseMs: 0, now: Date.now, sleep });
    const loader = createCachedLoader({ store: createMemoryStore() });
    const started: string[] = [];
    const load = (key: string, owner: string, signal?: AbortSignal) =>
      loader.load(
        key,
        1000,
        (s) =>
          queue.run(async () => {
            started.push(key);
            await sleep(100);
            return key;
          }, s),
        { owner, ...(signal ? { signal } : {}) },
      );
    const blocker = load("antes", "x");
    const [c1, c2] = [new AbortController(), new AbortController()];
    const a = load("junto", "a", c1.signal).catch((e: unknown) => e);
    await advance(1);
    const b = load("junto", "b");
    const lonely = load("sozinho", "c", c2.signal).catch((e: unknown) => e);
    const after = load("depois", "d");
    await advance(1);
    c1.abort();
    c2.abort();
    expect(await a).toBeInstanceOf(SourceBusyError);
    expect(await lonely).toBeInstanceOf(SourceBusyError);
    await advance(400);
    await Promise.all([blocker, after]);
    expect((await b).data).toBe("junto");
    expect(started).toEqual(["antes", "junto", "depois"]); // "junto" não perdeu o lugar
    // as vagas de "a" e "c" voltaram
    const again = load("outra", "c");
    await advance(200);
    expect((await again).data).toBe("outra");
  });

  it("a fila conta a chamada em execução no teto e recusa o que passa dele", async () => {
    const queue = createCallQueue({ minPauseMs: 0, now: Date.now, sleep, maxPending: 2 });
    const run = () => queue.run(() => sleep(10));
    const ok = [run(), run()];
    await expect(run()).rejects.toMatchObject({ reason: "full" });
    await advance(50);
    await Promise.all(ok);
    const after = run();
    await advance(50);
    await after;
  });
});

describe("busca de endereços: as mesmas regras", () => {
  it("fonte parada: 1 por conta, 10 no total, prazo de 9 s; em execução só 1; quem venceu não chega à fonte", async () => {
    const s = setup({ hang: true });
    const first = stopsFrom(1, 10).map((n) => s.geocode(`c${n}`, `rua${n}`));
    const mine = s.geocode("c1", "segunda");
    await advance(1);
    const extra = await s.geocode("c11", "extra");
    expect([extra.status, extra.took]).toEqual([503, 0]);
    expect(extra.body["error"]).toMatch(/ocupada/);
    expect(s.calls).toEqual(["rua1"]);
    await advance(9_000);
    const all = await Promise.all([...first, mine]);
    for (const r of all) expect(r.took).toBeLessThanOrEqual(9_001);
    expect(s.calls.length).toBeLessThanOrEqual(2);
    expect(s.calls).not.toContain("rua9");
    s.state.hang = false;
    await advance(9_000);
    const again = s.geocode("c11", "extra");
    await advance(2_000);
    expect((await again).status).toBe(200);
  });

  it("uma conta inundando não segura a outra; 3 ao mesmo tempo e 30 por minuto; cache responde na hora", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    const flood = Array.from({ length: 10 }, (_, i) => s.geocode("atacante", `rua${i}`));
    await advance(1);
    const legit = s.geocode("pessoa", "praca");
    await advance(3_000);
    expect((await legit).status).toBe(200);
    expect((await legit).took).toBeLessThan(1_500);
    expect((await Promise.all(flood)).filter((r) => r.status === 429)).toHaveLength(7);
    s.state.hang = true;
    const busy = stopsFrom(1, 10).map((n) => s.geocode(`c${n}`, `outra${n}`));
    await advance(1);
    for (let i = 0; i < 27; i++) expect((await s.geocode("atacante", "praca")).status).toBe(200);
    expect((await s.geocode("atacante", "praca")).status).toBe(429);
    await advance(20_000);
    await Promise.all(busy);
  });
});

describe("busca de endereços: erro, chamada dividida e dado vencido, pela rota", () => {
  it("depois de um erro, a vaga da conta e a da fila voltam", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    s.state.fail = true;
    const failed = stopsFrom(1, 10).map((n) => s.geocode(`c${n}`, `rua${n}`));
    await advance(9_000);
    for (const r of await Promise.all(failed)) expect(r.status).toBe(502);
    s.state.fail = false;
    const again = stopsFrom(1, 10).map((n) => s.geocode(`c${n}`, `nova${n}`));
    await advance(9_000);
    for (const r of await Promise.all(again)) expect(r.status).toBe(200);
  });

  it("quem desiste pelo prazo não derruba quem divide a mesma busca", async () => {
    const s = setup({ latencyMs: 7_000 });
    const blocker = s.geocode("x", "antes");
    await advance(1);
    const first = s.geocode("a", "junto");
    await advance(6_000);
    const second = s.geocode("b", "junto");
    await advance(9_000);
    expect((await blocker).status).toBe(200);
    expect((await first).status).toBe(503);
    expect((await second).status).toBe(200);
    expect(s.calls).toEqual(["antes", "junto"]);
  });

  it("com a fila cheia, uma busca vencida responde na hora", async () => {
    const s = setup();
    const seed = s.geocode("z", "praca");
    await advance(2_000);
    expect((await seed).status).toBe(200);
    await advance(11 * 60_000); // passou dos 10 minutos de validade, mas não de 1 hora
    s.state.hang = true;
    const busy = stopsFrom(1, 10).map((n) => s.geocode(`c${n}`, `rua${n}`));
    await advance(1);
    const old = await s.geocode("z", "praca");
    expect([old.status, old.took]).toEqual([200, 0]);
    expect((await s.geocode("z", "outra")).status).toBe(503);
    await advance(20_000);
    await Promise.all(busy);
  });
});

describe("pontos que o índice não conhece", () => {
  let dir = "";
  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  it("respondem (trajeto salvo com o cache frio), sob os limites, e só viram arquivo quando conhecidos", async () => {
    vi.useRealTimers();
    dir = await mkdtemp(join(tmpdir(), "busu-cache-"));
    const known = new Set([5]);
    const store = createSplitStore({
      durable: createDiskStore(dir),
      isDurable: createDurableRule((stopId) => known.has(stopId)),
    });
    const calls: string[] = [];
    const source = createMobilibusSource({
      api: createMobilibusRawApi(
        createMobilibusHttp({
          minPauseMs: 0,
          fetch: async (url) => {
            calls.push(url);
            return jsonResponse({ stopName: "Ponto", time: Date.now(), trips: [] });
          },
        }),
      ),
      cache: createCachedLoader({ store }),
    });
    const service = createJourneyService({ source, index: createStopIndex() });
    const ask = () => service.plan({ from: null, fromStops: [5, 123456], to: TO, fromRadiusM: 400, toRadiusM: 400 }, "a");
    const r = await ask();
    expect(r.boarding.candidates.map((c) => c.live)).toEqual(["ok", "ok"]);
    expect(await readdir(dir)).toEqual(["departures-5.json"]);
    await ask();
    expect(calls).toHaveLength(2); // o desconhecido também fica em cache, na memória
    known.add(123456);
    await store.set("departures-123456", { value: 1, storedAt: 2 });
    expect((await readdir(dir)).sort()).toEqual(["departures-123456.json", "departures-5.json"]);
    expect(await store.get("departures-123456")).toEqual({ value: 1, storedAt: 2 });
  });

  it("trajeto salvo com viagens e cache frio: as viagens vão para o disco, o ponto inventado não", async () => {
    vi.useRealTimers();
    dir = await mkdtemp(join(tmpdir(), "busu-cache-"));
    const now = () => Date.parse(departuresFixture(DEP_FILGUEIRAS_2124).serverTime);
    const index = createStopIndex();
    const store = createSplitStore({
      durable: createDiskStore(dir),
      isDurable: createDurableRule((stopId) => index.getStop(stopId) !== undefined),
    });
    const { fetch } = createFixtureFetch({ ...tripDetailsFileMap(), [`departures:${FILGUEIRAS_STOP}`]: DEP_FILGUEIRAS_2124, "departures:999": DEP_FILGUEIRAS_2124 });
    const source = createMobilibusSource({
      api: createMobilibusRawApi(createMobilibusHttp({ fetch, minPauseMs: 0 })),
      cache: createCachedLoader({ store, now }),
    });
    const service = createJourneyService({ source, index, now, timeBudgetMs: Infinity });
    const plan = (fromStops: number[]) => service.plan({ from: null, fromStops, to: CENTRO, fromRadiusM: 400, toRadiusM: 400 }, "a");
    const r = await plan([FILGUEIRAS_STOP, 999]);
    expect(r.options.length).toBeGreaterThan(0);
    const files = await readdir(dir);
    expect(files.some((f) => f.startsWith("trip-details-"))).toBe(true);
    expect(files).not.toContain("departures-999.json");
    // conhecido pelas viagens, o ponto de verdade pode ir para o disco
    const rule = createDurableRule((stopId) => index.getStop(stopId) !== undefined);
    expect([rule(`departures-${FILGUEIRAS_STOP}`), rule("departures-999"), rule("departures-"), rule("routes")]).toEqual([true, false, false, true]);
  });

  it("a memória dos desconhecidos tem teto", async () => {
    const durable = createBoundedStore(10);
    const store = createSplitStore({ durable, isDurable: () => false, maxEntries: 3 });
    for (let i = 0; i < 10; i++) await store.set(`departures-${i}`, { value: i, storedAt: i });
    const kept = await Promise.all(stopsFrom(0, 10).map((i) => store.get(`departures-${i}`)));
    expect(kept.filter(Boolean)).toHaveLength(3);
    expect(await durable.get("departures-9")).toBeUndefined();
  });
});
