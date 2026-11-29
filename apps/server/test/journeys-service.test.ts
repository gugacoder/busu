import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import type { JourneyErrorResponse, JourneyResponse } from "../src/journeys/contract.ts";
import { ALWAYS_CONSULT_RADIUS_M, resolveCandidates, usefulCandidates } from "../src/journeys/compute.ts";
import { distanceMeters } from "../src/journeys/geo.ts";
import { createJourneyService } from "../src/journeys/service.ts";
import { createStopIndex, loadStopIndexFromCache, type StopIndex } from "../src/journeys/stop-index.ts";
import { createMobilibusRawApi } from "../src/source/mobilibus/api.ts";
import { createMobilibusHttp } from "../src/source/mobilibus/http-client.ts";
import { createMobilibusSource } from "../src/source/mobilibus/source.ts";
import { createFakeClock, createFixtureFetch } from "./helpers.ts";
import {
  CENTRO,
  DEP_FILGUEIRAS_2124,
  DEP_RIGHT_SIDE_2131,
  DEP_WRONG_SIDE_2124,
  FILGUEIRAS_STOP,
  RIO_BRANCO_RIGHT_SIDE,
  RIO_BRANCO_WRONG_SIDE,
  RODOVIARIA,
  departuresFixture,
  fixtureIndex,
  tripDetailsFileMap,
} from "./journeys-fixtures.ts";

/**
 * Tudo servido pelas fixtures, com relógio falso a partir da hora da resposta gravada.
 * Sem `timeBudgetMs`, o pedido não tem limite de tempo (o relógio falso anda 1 s por chamada à base).
 */
function build(options: { index: StopIndex; departures: Record<number, string>; maxNewTrips?: number; timeBudgetMs?: number }) {
  const files: Record<string, string> = { ...tripDetailsFileMap() };
  for (const [stopId, file] of Object.entries(options.departures)) files[`departures:${stopId}`] = file;
  const first = Object.values(options.departures)[0] ?? DEP_FILGUEIRAS_2124;
  const clock = createFakeClock(Date.parse(departuresFixture(first).serverTime));
  const { fetch, calls } = createFixtureFetch(files);
  const store = createMemoryStore();
  const source = createMobilibusSource({
    api: createMobilibusRawApi(createMobilibusHttp({ fetch, now: clock.now, sleep: clock.sleep })),
    cache: createCachedLoader({ store, now: clock.now }),
  });
  const service = createJourneyService({
    source,
    index: options.index,
    now: clock.now,
    timeBudgetMs: options.timeBudgetMs ?? Infinity,
    ...(options.maxNewTrips !== undefined ? { maxNewTripsPerRequest: options.maxNewTrips } : {}),
  });
  const endpoint = (url: string) => new URL(url).pathname.split("/").pop();
  return { service, calls, clock, store, endpoint, app: createApp({ journeys: service }) };
}

const coords = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;

describe("orquestrador", () => {
  it("índice vazio: busca as partidas do ponto e as 6 listas de pontos, uma por vez, e responde", async () => {
    const { service, calls, endpoint } = build({
      index: createStopIndex(),
      departures: { [FILGUEIRAS_STOP]: DEP_FILGUEIRAS_2124 },
    });
    const r = await service.plan({
      from: null,
      fromStops: [FILGUEIRAS_STOP],
      to: CENTRO,
      fromRadiusM: 400,
      toRadiusM: 300,
    });
    expect(r.options.map((o) => o.routeNumber)).toEqual(["105", "103", "151", "100"]);
    expect(r.completeness).toEqual({ complete: true, missingTrips: 0, failedStops: [], pendingStops: [], tripLimitReached: false });
    expect(calls.map((c) => endpoint(c.url))).toEqual(["departures", ...Array(6).fill("trip-details")]);
    // a distância à origem aparece quando a origem vem junto
    const again = await service.plan({
      from: { lat: -21.66901207, lng: -43.30947113 },
      fromStops: [FILGUEIRAS_STOP],
      to: CENTRO,
      fromRadiusM: 400,
      toRadiusM: 300,
    });
    expect(again.boarding.used[0]).toMatchObject({ stopId: FILGUEIRAS_STOP, distanceFromOriginM: 0 });
    expect(calls).toHaveLength(7); // partidas no cache curto, listas no índice
  });

  it("limite de viagens novas: marca incompleto, diz quantas faltam, e o próximo pedido completa", async () => {
    const { service, calls, endpoint } = build({
      index: createStopIndex(),
      departures: { [RIO_BRANCO_RIGHT_SIDE]: DEP_RIGHT_SIDE_2131 },
      maxNewTrips: 40,
    });
    const q = { from: null, fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, fromRadiusM: 400, toRadiusM: 300 };
    const first = await service.plan(q);
    expect(first.completeness).toMatchObject({ complete: false, missingTrips: 62, tripLimitReached: true });
    // as viagens com ônibus de verdade vão primeiro: a 766 real já aparece
    expect(first.options.find((o) => o.routeNumber === "766")?.hasRealVehicle).toBe(true);
    expect(calls.filter((c) => endpoint(c.url) === "trip-details")).toHaveLength(40);

    const second = await service.plan(q);
    expect(second.completeness).toMatchObject({ complete: false, missingTrips: 22, tripLimitReached: true });
    const third = await service.plan(q);
    expect(third.completeness).toMatchObject({ complete: true, missingTrips: 0, tripLimitReached: false });
    expect(third.options).toHaveLength(7);
    expect(calls.filter((c) => endpoint(c.url) === "trip-details")).toHaveLength(102);
  });

  it("tempo do pedido: responde com o que já sabe, continua em segundo plano, e o próximo pedido completa", async () => {
    const { service, calls, endpoint } = build({
      index: createStopIndex(),
      departures: { [RIO_BRANCO_RIGHT_SIDE]: DEP_RIGHT_SIDE_2131 },
      timeBudgetMs: 12_000,
    });
    const q = { from: null, fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, fromRadiusM: 400, toRadiusM: 300 };
    const first = await service.plan(q);
    // 1 chamada de partidas e as viagens que couberam em 12 s (1 s de pausa entre chamadas)
    const tripsInTime = calls.filter((c) => endpoint(c.url) === "trip-details").length;
    expect(tripsInTime).toBeGreaterThan(5);
    expect(tripsInTime).toBeLessThanOrEqual(13);
    expect(first.completeness).toMatchObject({ complete: false, missingTrips: 102 - tripsInTime, pendingStops: [], tripLimitReached: true });
    // as com ônibus de verdade vão primeiro
    expect(first.options.find((o) => o.routeNumber === "766")?.hasRealVehicle).toBe(true);

    await service.idle(); // o resto foi buscado depois da resposta
    expect(calls.filter((c) => endpoint(c.url) === "trip-details")).toHaveLength(102);
    const second = await service.plan(q);
    expect(second.completeness).toMatchObject({ complete: true, missingTrips: 0, tripLimitReached: false });
    expect(second.options).toHaveLength(7);
  });

  it("ponto que não coube no tempo fica pendente (não é falha da base) e vem no próximo pedido", async () => {
    const { service } = build({
      index: fixtureIndex(),
      departures: {
        [FILGUEIRAS_STOP]: DEP_FILGUEIRAS_2124,
        [RIO_BRANCO_RIGHT_SIDE]: DEP_RIGHT_SIDE_2131,
        [RIO_BRANCO_WRONG_SIDE]: DEP_WRONG_SIDE_2124,
      },
      timeBudgetMs: 500,
    });
    const q = {
      from: null,
      fromStops: [FILGUEIRAS_STOP, RIO_BRANCO_RIGHT_SIDE, RIO_BRANCO_WRONG_SIDE],
      to: RODOVIARIA,
      fromRadiusM: 400,
      toRadiusM: 300,
    };
    const first = await service.plan(q);
    expect(first.completeness.complete).toBe(false);
    expect(first.completeness.failedStops).toEqual([]);
    expect(first.completeness.pendingStops.length).toBeGreaterThan(0);
    expect(first.boarding.candidates.filter((c) => c.live === "unavailable").map((c) => c.stopId)).toEqual(first.completeness.pendingStops);

    await service.idle();
    // sem tempo de novo, mas as partidas lidas em segundo plano (há menos de 90 s) valem
    const second = await service.plan(q);
    expect(second.completeness).toMatchObject({ failedStops: [], pendingStops: [] });
    expect(second.boarding.candidates.every((c) => c.live === "ok")).toBe(true);
    expect(second.options.map((o) => o.routeNumber)).toContain("766");
  });

  it("raio grande: os pontos de longe só são consultados quando mudam a resposta", async () => {
    const index = fixtureIndex();
    const from = index.getStop(RIO_BRANCO_WRONG_SIDE)!;
    const base = { from: { lat: from.lat, lng: from.lng }, fromStops: null, to: RODOVIARIA, toRadiusM: 300 };
    const all = resolveCandidates({ ...base, fromRadiusM: 1000 }, index);
    const kept = usefulCandidates(all, { ...base, fromRadiusM: 1000 }, index);
    const near = all.filter((c) => c.distanceM! <= ALWAYS_CONSULT_RADIUS_M);
    expect(all.length).toBeGreaterThan(40);
    // tudo o que está perto continua sendo consultado; de longe, bem poucos
    expect(kept.slice(0, near.length)).toEqual(near);
    expect(kept.length - near.length).toBeLessThan(10);
    expect(kept.length).toBeLessThan(all.length / 2);
    // nenhuma viagem que chega ao destino se perde: as dos pontos descartados embarcam num ponto escolhido
    const serving = (stopId: number) =>
      index.tripsAt(stopId).filter(({ tripId, sequence }) => {
        const trip = index.getTrip(tripId)!;
        return trip.stops.slice(sequence).some((s) => distanceMeters(RODOVIARIA, s) <= 300);
      });
    const tripsOf = (list: typeof all) => new Set(list.flatMap((c) => serving(c.stopId).map((t) => t.tripId)));
    expect(tripsOf(kept)).toEqual(tripsOf(all));
    expect(tripsOf(all).size).toBeGreaterThan(0);
    // até 400 m nada muda: todos os candidatos, como antes
    const small = resolveCandidates({ ...base, fromRadiusM: 400 }, index);
    expect(usefulCandidates(small, { ...base, fromRadiusM: 400 }, index)).toEqual(small);
  });

  it("viagem que a base não entrega fica como faltante, sem derrubar o pedido", async () => {
    const { service } = build({
      index: fixtureIndex(),
      departures: { [RIO_BRANCO_WRONG_SIDE]: DEP_WRONG_SIDE_2124 },
    });
    const r = await service.plan({
      from: null,
      fromStops: [RIO_BRANCO_WRONG_SIDE],
      to: RODOVIARIA,
      fromRadiusM: 400,
      toRadiusM: 300,
    });
    expect(r.options).toEqual([]);
    expect(r.completeness).toMatchObject({ complete: false, missingTrips: 7, tripLimitReached: false });
  });

  it("o índice cresce com as viagens buscadas e se reconstrói do cache", async () => {
    const index = createStopIndex();
    const { service, store } = build({ index, departures: { [FILGUEIRAS_STOP]: DEP_FILGUEIRAS_2124 } });
    await service.plan({ from: null, fromStops: [FILGUEIRAS_STOP], to: CENTRO, fromRadiusM: 400, toRadiusM: 300 });
    expect(index.tripCount).toBe(6);
    const rebuilt = await loadStopIndexFromCache(store);
    expect(rebuilt.tripCount).toBe(6);
    expect(rebuilt.getStop(FILGUEIRAS_STOP)?.name).toMatch(/Orlando Riani/);
  });
});

describe("GET /api/journeys", () => {
  const filgueiras = { lat: -21.66901207, lng: -43.30947113 };

  it("caso 1 pela rota, servido pelas fixtures", async () => {
    const { app, calls } = build({ index: fixtureIndex(), departures: { [FILGUEIRAS_STOP]: DEP_FILGUEIRAS_2124 } });
    const res = await app.request(
      `/api/journeys?from=${coords(filgueiras)}&to=${coords(CENTRO)}&fromRadius=30&toRadius=300`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as JourneyResponse;
    expect(body.options.map((o) => [o.routeNumber, o.next?.clock, o.next?.tomorrow, o.alight.distanceToDestinationM])).toEqual([
      ["105", "21:25:07", false, 138],
      ["103", "21:44:35", false, 138],
      ["151", "21:53:32", false, 271],
      ["100", "05:31:26", true, 271],
    ]);
    expect(body.completeness.complete).toBe(true);
    expect(body.boarding.used).toEqual([
      expect.objectContaining({ stopId: FILGUEIRAS_STOP, distanceFromOriginM: 0 }),
    ]);
    expect(calls).toHaveLength(1); // só as partidas: as listas já estavam no índice
  });

  it("com o raio padrão (400 m) entram pontos vizinhos; sem partidas deles, o resultado diz que está incompleto", async () => {
    const { app } = build({ index: fixtureIndex(), departures: { [FILGUEIRAS_STOP]: DEP_FILGUEIRAS_2124 } });
    const res = await app.request(`/api/journeys?from=${coords(filgueiras)}&to=${coords(CENTRO)}&toRadius=300`);
    const body = (await res.json()) as JourneyResponse;
    expect(body.request.fromRadiusM).toBe(400);
    expect(body.boarding.candidates.length).toBeGreaterThan(1);
    expect(body.completeness.complete).toBe(false);
    expect(body.completeness.failedStops).not.toContain(FILGUEIRAS_STOP);
    expect(body.options.map((o) => o.routeNumber)).toEqual(["105", "103", "151", "100"]);
  });

  it("fromStops sem from: usa só os pontos dados", async () => {
    const { app } = build({
      index: fixtureIndex(),
      departures: { [RIO_BRANCO_RIGHT_SIDE]: DEP_RIGHT_SIDE_2131, [RIO_BRANCO_WRONG_SIDE]: DEP_WRONG_SIDE_2124 },
    });
    const res = await app.request(
      `/api/journeys?fromStops=${RIO_BRANCO_WRONG_SIDE},${RIO_BRANCO_RIGHT_SIDE}&to=${coords(RODOVIARIA)}&toRadius=300`,
    );
    const body = (await res.json()) as JourneyResponse;
    expect(body.options).toHaveLength(7);
    expect(body.boarding.used.map((s) => s.stopId)).toEqual([RIO_BRANCO_RIGHT_SIDE]);
    expect(body.boarding.used[0]?.distanceFromOriginM).toBeNull();
  });

  it.each([
    ["sem destino", `/api/journeys?from=-21.7,-43.3`, /destino/],
    ["sem origem", `/api/journeys?to=-21.7,-43.3`, /origem/],
    ["coordenada malformada", `/api/journeys?from=abc&to=-21.7,-43.3`, /latitude,longitude/],
    ["coordenada não numérica", `/api/journeys?from=x,y&to=-21.7,-43.3`, /não é número/],
    ["fora do mapa", `/api/journeys?from=-121.7,-43.3&to=-21.7,-43.3`, /fora do mapa/],
    ["raio negativo", `/api/journeys?from=-21.7,-43.3&to=-21.7,-43.3&toRadius=-5`, /toRadius/],
    ["raio grande demais", `/api/journeys?from=-21.7,-43.3&to=-21.7,-43.3&fromRadius=99999`, /fromRadius/],
    ["pontos inválidos", `/api/journeys?fromStops=12,abc&to=-21.7,-43.3`, /fromStops/],
  ])("entrada inválida (%s) dá 400 com mensagem em português", async (_label, url, message) => {
    const { app, calls } = build({ index: createStopIndex(), departures: {} });
    const res = await app.request(url);
    expect(res.status).toBe(400);
    const body = (await res.json()) as JourneyErrorResponse;
    expect(body.error).toMatch(message);
    expect(calls).toHaveLength(0);
  });

  it("sem o serviço configurado responde 503", async () => {
    const res = await createApp().request(`/api/journeys?from=-21.7,-43.3&to=-21.7,-43.3`);
    expect(res.status).toBe(503);
  });
});
