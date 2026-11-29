import { describe, expect, it } from "vitest";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import { createMobilibusRawApi } from "../src/source/mobilibus/api.ts";
import { createMobilibusHttp, type FetchLike } from "../src/source/mobilibus/http-client.ts";
import { createMobilibusSource } from "../src/source/mobilibus/source.ts";
import {
  createFakeClock,
  createFakeFetch,
  createFixtureFetch,
  jsonResponse,
  readFixture,
} from "./helpers.ts";

function build(fetch: FetchLike) {
  const clock = createFakeClock();
  const http = createMobilibusHttp({ fetch, now: clock.now, sleep: clock.sleep });
  const source = createMobilibusSource({
    api: createMobilibusRawApi(http),
    cache: createCachedLoader({ store: createMemoryStore(), now: clock.now }),
  });
  return { clock, source };
}

const FILES = {
  routes: "routes.json",
  "timetable:942353": "timetable-942353.json",
  "trip-details:8785782": "trip-details-8785782.json",
  "departures:28327063": "departures-28327063-2033.json",
};

describe("fonte Mobilibus (cliente + conversão + cache, sem rede)", () => {
  it("devolve o contrato do app nos quatro endpoints", async () => {
    const { fetch, calls } = createFixtureFetch(FILES);
    const { source } = build(fetch);

    const routes = await source.routes();
    expect(routes.data.find((r) => r.number === "151")?.id).toBe(942353);

    const timetable = await source.timetable(942353);
    expect(timetable.data?.routeNumber).toBe("151");

    const trip = await source.tripDetails(8785782);
    expect(trip.data.stops[0]?.sequence).toBe(1);

    const departures = await source.departures(28327063);
    expect(departures.data.trips.find((t) => t.routeNumber === "151")?.departures[0]?.kind).toBe(
      "real",
    );

    expect(calls.map((c) => new URL(c.url).pathname.split("/").pop())).toEqual([
      "routes",
      "timetable",
      "trip-details",
      "departures",
    ]);
  });

  it("cache curto de departures: 20 s; cache longo dos demais: 24 h", async () => {
    const { fetch, calls } = createFixtureFetch(FILES);
    const { clock, source } = build(fetch);

    await source.departures(28327063);
    await source.routes();
    expect(calls).toHaveLength(2);

    clock.advance(15_000); // dentro dos 20 s
    await source.departures(28327063);
    await source.routes();
    expect(calls).toHaveLength(2);

    clock.advance(6_000); // 21 s: departures venceu, routes não
    const again = await source.departures(28327063);
    await source.routes();
    expect(again.stale).toBe(false);
    expect(calls).toHaveLength(3);

    clock.advance(24 * 3600 * 1000); // um dia depois: tudo venceu
    await source.routes();
    expect(calls).toHaveLength(4);
  });

  it("pedidos iguais simultâneos geram uma chamada à base", async () => {
    const { fetch, calls } = createFixtureFetch(FILES);
    const { source } = build(fetch);

    const [a, b, c] = await Promise.all([
      source.departures(28327063),
      source.departures(28327063),
      source.departures(28327063),
    ]);
    expect(calls).toHaveLength(1);
    expect(a.data).toEqual(b.data);
    expect(b.data).toEqual(c.data);
  });

  it("base fora do ar com dado guardado: devolve o dado velho marcado", async () => {
    let down = false;
    const { fetch } = createFakeFetch(() =>
      down ? jsonResponse({ error: "indisponível" }, 503) : jsonResponse(readDepartures()),
    );
    const { clock, source } = build(fetch);

    const fresh = await source.departures(28327063);
    expect(fresh.stale).toBe(false);

    down = true;
    clock.advance(60_000);
    const old = await source.departures(28327063);
    expect(old.stale).toBe(true);
    expect(old.ageMs).toBeGreaterThanOrEqual(60_000);
    expect(old.data).toEqual(fresh.data);
  });

  it("base fora do ar sem dado guardado: erro tipado", async () => {
    const { fetch } = createFakeFetch(() => jsonResponse({ error: "indisponível" }, 503));
    const { source } = build(fetch);
    await expect(source.departures(1)).rejects.toMatchObject({ kind: "http", status: 503 });
  });

  it("resposta fora do formato vira erro tipado e não entra no cache", async () => {
    let n = 0;
    const { fetch, calls } = createFakeFetch(() =>
      ++n === 1 ? jsonResponse({ trips: "lixo" }) : jsonResponse(readDepartures()),
    );
    const { source } = build(fetch);

    await expect(source.departures(28327063)).rejects.toMatchObject({ kind: "invalid-response" });
    const ok = await source.departures(28327063);
    expect(ok.data.trips.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(2);
  });
});

function readDepartures() {
  return readFixture("departures-28327063-2033.json");
}
