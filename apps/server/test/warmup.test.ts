import { describe, expect, it } from "vitest";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { loadStopIndexFromCache } from "../src/journeys/stop-index.ts";
import type { Route, RouteTimetable, Trip } from "../src/source/mobilibus/contract.ts";
import type { MobilibusSource } from "../src/source/mobilibus/source.ts";
import { seedFixtures } from "../src/tools/seed-fixtures.ts";
import { runWarmup, type WarmupOptions } from "../src/tools/warmup-run.ts";
import { ALL_TRIPS } from "./journeys-fixtures.ts";

const TTL = 24 * 3600 * 1000;

const routes: Route[] = [
  { id: 1, number: "151", name: "A", color: "", textColor: "" },
  { id: 2, number: "100", name: "B", color: "", textColor: "" },
];
const tables: Record<number, number[]> = { 1: [11, 12], 2: [21] };

/** Fonte falsa com cache de verdade por cima; `calls` anota só as idas à "base". */
function setup(failing: (id: string) => boolean = () => false) {
  const store = createMemoryStore();
  const clock = { t: 1_000_000 };
  const cache = createCachedLoader({ store, now: () => clock.t });
  const calls: string[] = [];
  const hit = async <T>(key: string, value: T) =>
    cache.load(key, TTL, async () => {
      calls.push(key);
      if (failing(key)) throw new Error("base fora");
      return value;
    });
  const source: MobilibusSource = {
    routes: () => hit("routes", routes),
    timetable: (id) =>
      hit<RouteTimetable | null>(`timetable-${id}`, {
        routeId: id, routeNumber: "", routeName: "", directions: [],
        trips: (tables[id] ?? []).map((t) => ({ id: t, name: "", directionId: 0, variant: 0 })),
      }),
    tripDetails: (id) =>
      hit<Trip>(`trip-details-${id}`, {
        id, stops: [{ id: id * 10, name: "p", lat: 0, lng: 0, sequence: 1, secondsFromStart: 0, waitSeconds: 0 }],
      } as unknown as Trip),
    departures: () => {
      throw new Error("não usado");
    },
  };
  const run = (options: Partial<WarmupOptions> = {}) =>
    runWarmup({ source, store, now: () => clock.t, out: () => {}, options: { maxErrors: 3, ...options } });
  return { store, calls, run };
}

describe("warmup", () => {
  it("percorre linhas, tabelas e viagens; a segunda rodada não faz chamadas", async () => {
    const { calls, run } = setup();
    const first = await run();
    expect(calls).toHaveLength(1 + 2 + 3);
    expect(first).toMatchObject({ routes: 2, timetables: 2, trips: 3, calls: 6, stops: 3, exitCode: 0 });
    calls.length = 0;
    const second = await run();
    expect(calls).toHaveLength(0);
    expect(second).toMatchObject({ calls: 0, fromCache: 6 });
  });

  it("--max-calls corta", async () => {
    const { calls, run } = setup();
    const s = await run({ maxCalls: 3 });
    expect(calls).toHaveLength(3);
    expect(s.stoppedAt).toContain("limite");
    expect(s.exitCode).toBe(0);
  });

  it("três falhas seguidas encerram com erro", async () => {
    const { calls, run } = setup((k) => k.startsWith("trip-details-") || k === "timetable-2");
    const s = await run();
    expect(s.exitCode).not.toBe(0);
    expect(s.stoppedAt).toBeDefined();
    expect(calls.filter((k) => k.startsWith("trip-details-"))).toHaveLength(2);
    expect(s.failures).toHaveLength(3);
  });

  it("uma falha isolada não encerra", async () => {
    const { run } = setup((k) => k === "trip-details-11");
    const s = await run();
    expect(s.exitCode).toBe(0);
    expect(s.failures).toEqual(["trip-details-11 (linha 151)"]);
    expect(s.trips).toBe(2);
  });

  it("--routes filtra pelo número", async () => {
    const { calls, run } = setup();
    const s = await run({ routes: ["100"] });
    expect(calls).toEqual(["routes", "timetable-2", "trip-details-21"]);
    expect(s.routes).toBe(1);
  });

  it("--dry-run não chama a base e avisa quando faltam tabelas", async () => {
    const { calls, run } = setup();
    const s = await run({ dryRun: true });
    expect(calls).toHaveLength(0);
    expect(s.calls).toBe(1);
  });

  it("--seed-fixtures deixa o índice com os pontos das fixtures, sem chamadas", async () => {
    const { store, calls, run } = setup();
    const n = await seedFixtures(store, 1_000_000);
    expect(n).toBeGreaterThanOrEqual(1 + 3 + ALL_TRIPS.length);
    const expected = new Set(ALL_TRIPS.flatMap((t) => t.stops.map((s) => s.id))).size;
    expect((await loadStopIndexFromCache(store)).stopCount).toBe(expected);
    const s = await run({ dryRun: true });
    expect(calls).toHaveLength(0);
    expect(s.stops).toBe(expected);
  });
});
