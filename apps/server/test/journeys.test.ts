import { describe, expect, it } from "vitest";
import { computeJourneys, type JourneyQuery, type LiveDepartures } from "../src/journeys/compute.ts";
import type { JourneyOptionDto, JourneyResponse, RealDepartureDto } from "../src/journeys/contract.ts";
import { distanceMeters } from "../src/journeys/geo.ts";
import { createStopIndex, loadStopIndexFromCache } from "../src/journeys/stop-index.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import type { StopDepartures } from "../src/source/mobilibus/contract.ts";
import {
  ALL_TRIPS,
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
  liveFrom,
} from "./journeys-fixtures.ts";

const index = fixtureIndex();

function query(partial: Partial<JourneyQuery> & Pick<JourneyQuery, "to">): JourneyQuery {
  return { from: null, fromStops: null, fromRadiusM: 400, toRadiusM: 400, ...partial };
}

function run(
  q: JourneyQuery,
  live: Record<number, StopDepartures | LiveDepartures>,
  now?: number,
): JourneyResponse {
  const map = new Map<number, LiveDepartures>();
  for (const [id, value] of Object.entries(live)) {
    map.set(Number(id), "data" in value ? value : liveFrom(value));
  }
  const at = now ?? Math.max(...[...map.values()].map((l) => l.fetchedAt));
  return computeJourneys({ query: q, index, live: map, now: at });
}

const lines = (r: JourneyResponse) => r.options.map((o) => o.routeNumber);
const tripCount = (r: JourneyResponse) => r.options.reduce((n, o) => n + o.variants.length, 0);
const option = (r: JourneyResponse, number: string): JourneyOptionDto => {
  const found = r.options.find((o) => o.routeNumber === number);
  if (!found) throw new Error(`linha ${number} não está na resposta`);
  return found;
};

// O documento mede com distância truncada (137,9 m -> "137 m"); aqui arredondamos.
const near = (actual: number, documented: number) =>
  expect(Math.abs(actual - documented)).toBeLessThanOrEqual(1);

describe("índice de pontos", () => {
  it("um stopId em várias viagens é um ponto só, com a posição em cada viagem", () => {
    expect(index.tripCount).toBe(180);
    const passing = index.tripsAt(FILGUEIRAS_STOP);
    expect(passing).toContainEqual({ tripId: 8785485, sequence: 7 });
    expect(passing).toContainEqual({ tripId: 8785783, sequence: 10 });
    const stops = ALL_TRIPS.flatMap((t) => t.stops.map((s) => s.id));
    expect(index.stopCount).toBe(new Set(stops).size);
  });

  it("acha pontos num raio, do mais perto ao mais longe, com a distância", () => {
    const stop = index.getStop(FILGUEIRAS_STOP);
    if (!stop) throw new Error("ponto ausente");
    const found = index.stopsNear(stop, 300);
    expect(found[0]).toMatchObject({ stop: { id: FILGUEIRAS_STOP }, distanceM: 0 });
    expect(found.every((n) => n.distanceM <= 300)).toBe(true);
    expect(found.map((n) => n.distanceM)).toEqual([...found.map((n) => n.distanceM)].sort((a, b) => a - b));
  });

  it("cresce com viagem nova e se reconstrói das viagens guardadas no cache", async () => {
    const small = createStopIndex();
    expect(small.stopsNear(CENTRO, 400)).toEqual([]);
    const trip = ALL_TRIPS.find((t) => t.id === 8785485);
    if (!trip) throw new Error("viagem ausente");
    small.addTrip(trip);
    expect(small.hasTrip(8785485)).toBe(true);
    expect(small.stopsNear(CENTRO, 300).length).toBeGreaterThan(0);

    const store = createMemoryStore();
    for (const t of ALL_TRIPS.slice(0, 10)) {
      await store.set(`trip-details-${t.id}`, { value: t, storedAt: 1 });
    }
    await store.set("departures-1", { value: { trips: [] }, storedAt: 1 });
    const rebuilt = await loadStopIndexFromCache(store);
    expect(rebuilt.tripCount).toBe(10);
  });
});

describe("caso 1, Filgueiras → Centro (ponto 28325262, 21:24)", () => {
  const dep = departuresFixture(DEP_FILGUEIRAS_2124);

  it("a 300 m servem 103, 105, 151 e 100, em 6 viagens; nenhuma real", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 300 }), {
      [FILGUEIRAS_STOP]: dep,
    });
    expect([...lines(r)].sort()).toEqual(["100", "103", "105", "151"]);
    expect(tripCount(r)).toBe(6);
    near(option(r, "103").alight.distanceToDestinationM, 137);
    near(option(r, "105").alight.distanceToDestinationM, 137);
    near(option(r, "151").alight.distanceToDestinationM, 270);
    near(option(r, "100").alight.distanceToDestinationM, 270);
    expect(option(r, "103").alight.name).toMatch(/Getúlio Vargas 501-555/);
    expect(option(r, "151").alight.name).toMatch(/Rio Branco 2004-2006/);
    expect(r.options.some((o) => o.hasRealVehicle)).toBe(false);
    expect(r.completeness.complete).toBe(true);
  });

  it("horas: 105 21:25:07, 103 21:44:35, 151 21:53:32 (última de hoje), 100 só amanhã 05:31:26", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 300 }), {
      [FILGUEIRAS_STOP]: dep,
    });
    // ordem: o que passa antes, e o de amanhã depois dos de hoje
    expect(lines(r)).toEqual(["105", "103", "151", "100"]);
    expect(option(r, "105").next).toMatchObject({ clock: "21:25:07", tomorrow: false, kind: "table", tripId: 8785502 });
    expect(option(r, "103").next).toMatchObject({ clock: "21:44:35", tomorrow: false });
    const l151 = option(r, "151");
    expect(l151.next?.clock).toBe("21:53:32");
    expect(l151.lastToday?.clock).toBe("21:53:32");
    expect(l151.following).toMatchObject({ clock: "05:18:32", tomorrow: true });
    const l100 = option(r, "100");
    expect(l100.next).toMatchObject({ clock: "05:31:26", tomorrow: true, tripId: 8785534 });
    expect(l100.lastToday).toBeNull();
    expect(l100.today).toEqual([]);
    expect(l100.firstTomorrow?.clock).toBe("05:31:26");
    expect(l100.following).toMatchObject({ clock: "07:41:16", tripId: 8785533 });
  });

  it("variantes da 105 juntas numa opção, cada partida dizendo de qual viagem é", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 300 }), {
      [FILGUEIRAS_STOP]: dep,
    });
    const l105 = option(r, "105");
    expect(l105.variants.map((v) => v.tripId)).toEqual([8785500, 8785502]);
    expect(l105.variants.map((v) => v.boardingSequence)).toEqual([9, 10]);
    expect(l105.today.every((d) => d.tripId === 8785502)).toBe(true);
    expect(l105.tomorrow.map((d) => [d.tripId, d.clock])).toContainEqual([8785500, "04:14:39"]);
    expect(l105.today.map((d) => d.clock)).toEqual(["21:25:07", "22:25:07", "23:25:07"]);
    expect(l105.lastToday?.clock).toBe("23:25:07");
    expect(l105.firstTomorrow).toBeNull();
  });

  it("a 150 m só 103 e 105", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 150 }), {
      [FILGUEIRAS_STOP]: dep,
    });
    expect([...lines(r)].sort()).toEqual(["103", "105"]);
    expect(r.boarding.candidates[0]).toMatchObject({ linesTotal: 4, tripsTotal: 6, linesServing: 2 });
  });
});

describe("caso 2, Rio Branco → rodoviária", () => {
  const right = departuresFixture(DEP_RIGHT_SIDE_2131);
  const wrong = departuresFixture(DEP_WRONG_SIDE_2124);

  it("lado certo (28324825, 21:31): 7 linhas, 9 viagens, 766 com 3 variantes, 1 real a 1 ponto", () => {
    const r = run(query({ fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, toRadiusM: 300 }), {
      [RIO_BRANCO_RIGHT_SIDE]: right,
    });
    expect([...lines(r)].sort()).toEqual(["620", "622", "626", "640", "646", "647", "766"]);
    expect(tripCount(r)).toBe(9);
    const l766 = option(r, "766");
    expect(l766.variants.map((v) => v.tripId)).toEqual([8785646, 8785647, 8785648]);

    const real = r.options.flatMap((o) => [...o.today, ...o.tomorrow]).filter((d) => d.kind === "real");
    expect(real).toHaveLength(1);
    expect(real[0]).toMatchObject({
      tripId: 8785647,
      vehicleId: "257",
      stopsAway: 1,
      atOrPastBoarding: false,
      clock: "21:32:56",
      gpsAgeSeconds: 78,
    });
    expect(l766.hasRealVehicle).toBe(true);
    expect(r.options[0]?.routeNumber).toBe("766"); // passa antes de todas

    near(option(r, "640").alight.distanceToDestinationM, 0);
    for (const n of ["766", "646", "647", "620"]) near(option(r, n).alight.distanceToDestinationM, 96);
    for (const n of ["622", "626"]) near(option(r, n).alight.distanceToDestinationM, 292);
    expect(option(r, "640").next?.clock).toBe("22:05:02");
    expect(option(r, "620").next).toMatchObject({ clock: "06:20:10", tomorrow: true });
    expect(r.boarding.candidates[0]).toMatchObject({ linesTotal: 94, tripsTotal: 102, linesServing: 7 });
  });

  it("lado errado (28324578, 21:24): zero linhas; a 640 de lá vem da rodoviária (sentido errado)", () => {
    const r = run(query({ fromStops: [RIO_BRANCO_WRONG_SIDE], to: RODOVIARIA, toRadiusM: 300 }), {
      [RIO_BRANCO_WRONG_SIDE]: wrong,
    });
    expect(r.options).toEqual([]);
    expect(r.boarding.candidates[0]).toMatchObject({
      linesTotal: 71,
      tripsTotal: 82,
      linesServing: 0,
      tripsUnknown: 7, // as 7 viagens sem lista de pontos, também no documento
    });
    expect(r.completeness).toMatchObject({ complete: false, missingTrips: 7 });
  });

  it("lugar com os dois lados: o cálculo acha o lado certo e diz que o outro não serve", () => {
    const a = index.getStop(RIO_BRANCO_WRONG_SIDE);
    const b = index.getStop(RIO_BRANCO_RIGHT_SIDE);
    if (!a || !b) throw new Error("pontos ausentes");
    near(distanceMeters(a, b), 247);
    const between = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    const r = run(
      query({ from: between, fromRadiusM: 150, to: RODOVIARIA, toRadiusM: 300 }),
      { [RIO_BRANCO_RIGHT_SIDE]: right, [RIO_BRANCO_WRONG_SIDE]: wrong },
    );
    expect(r.boarding.candidates.map((c) => c.stopId).sort()).toEqual(
      [RIO_BRANCO_WRONG_SIDE, RIO_BRANCO_RIGHT_SIDE].sort(),
    );
    expect(r.options).toHaveLength(7);
    expect(r.options.every((o) => o.boarding.stopId === RIO_BRANCO_RIGHT_SIDE)).toBe(true);
    expect(r.boarding.used.map((s) => s.stopId)).toEqual([RIO_BRANCO_RIGHT_SIDE]);
    const other = r.boarding.candidates.find((c) => c.stopId === RIO_BRANCO_WRONG_SIDE);
    expect(other).toMatchObject({ linesTotal: 71, linesServing: 0, usedForBoarding: false });
    expect(r.freshness.oldestLiveAgeSeconds).toBe(418); // 21:24:26 -> 21:31:24
  });

  it("raio na borda: a 350 m sobem para 13 linhas", () => {
    const r = run(query({ fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, toRadiusM: 350 }), {
      [RIO_BRANCO_RIGHT_SIDE]: right,
    });
    expect(r.options).toHaveLength(13);
    for (const n of ["600", "601", "602", "611", "612", "636"]) {
      near(option(r, n).alight.distanceToDestinationM, 301);
    }
  });
});

describe("regras", () => {
  const right = departuresFixture(DEP_RIGHT_SIDE_2131);
  const wrong = departuresFixture(DEP_WRONG_SIDE_2124);

  it("destino antes do embarque não serve (640 ida: rodoviária é o 1º ponto, embarque o 10º)", () => {
    const trip = index.getTrip(8785191);
    if (!trip) throw new Error("viagem ausente");
    expect(distanceMeters(RODOVIARIA, trip.stops[0] ?? { lat: 0, lng: 0 })).toBeLessThan(1);
    const td = wrong.trips.find((t) => t.tripId === 8785191);
    expect(td?.stopSequence).toBe(10);
    const only: StopDepartures = { ...wrong, trips: td ? [td] : [] };
    const r = run(query({ fromStops: [RIO_BRANCO_WRONG_SIDE], to: RODOVIARIA, toRadiusM: 300 }), {
      [RIO_BRANCO_WRONG_SIDE]: only,
    });
    expect(r.options).toEqual([]);
  });

  it("stopsAway nunca é negativo: carro que já passou do ponto dá 0 e o indicador", () => {
    const passed: StopDepartures = {
      ...right,
      trips: right.trips.map((t) =>
        t.tripId !== 8785647
          ? t
          : {
              ...t,
              departures: t.departures.map((d) =>
                d.vehicle ? { ...d, vehicle: { ...d.vehicle, nextStopSequence: 11 } } : d,
              ),
            },
      ),
    };
    const r = run(query({ fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, toRadiusM: 300 }), {
      [RIO_BRANCO_RIGHT_SIDE]: passed,
    });
    const real = option(r, "766").next as RealDepartureDto;
    expect(real.kind).toBe("real");
    expect(real.stopsAway).toBe(0);
    expect(real.atOrPastBoarding).toBe(true);
  });

  it("idade do GPS é recalculada contra o 'agora' injetado", () => {
    const now = Date.parse(right.serverTime) + 60_000;
    const r = run(
      query({ fromStops: [RIO_BRANCO_RIGHT_SIDE], to: RODOVIARIA, toRadiusM: 300 }),
      { [RIO_BRANCO_RIGHT_SIDE]: right },
      now,
    );
    expect((option(r, "766").next as RealDepartureDto).gpsAgeSeconds).toBe(78 + 60);
    expect(r.generatedAt).toBe(new Date(now).toISOString());
    expect(r.freshness.oldestLiveAgeSeconds).toBe(60);
  });

  it("partida de amanhã ordena depois das de hoje, mesmo com hora menor", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 300 }), {
      [FILGUEIRAS_STOP]: departuresFixture(DEP_FILGUEIRAS_2124),
    });
    expect(r.options.at(-1)?.routeNumber).toBe("100");
    const all = r.options.flatMap((o) => [...o.today, ...o.tomorrow]);
    for (const o of r.options) {
      const list = [...o.today, ...o.tomorrow];
      expect(list.map((d) => d.at)).toEqual([...list.map((d) => d.at)].sort());
    }
    expect(all.filter((d) => d.tomorrow).every((d) => d.at > "2026-11-29T03:00:00.000Z")).toBe(true);
  });

  it("tabela que já passou (dado mais velho que agora) sai; dado de reserva marca stale", () => {
    const dep = departuresFixture(DEP_FILGUEIRAS_2124);
    const live: LiveDepartures = { data: dep, fetchedAt: Date.parse(dep.serverTime), stale: true };
    const later = Date.parse(dep.serverTime) + 30 * 60_000; // 21:54:24
    const r = run(query({ fromStops: [FILGUEIRAS_STOP], to: CENTRO, toRadiusM: 300 }), { [FILGUEIRAS_STOP]: live }, later);
    expect(option(r, "105").next?.clock).toBe("22:25:07");
    expect(option(r, "151").lastToday).toBeNull();
    expect(option(r, "151").firstTomorrow?.clock).toBe("05:18:32");
    expect(r.freshness).toEqual({ oldestLiveAgeSeconds: 1800, anyStale: true });
    expect(r.boarding.candidates[0]?.live).toBe("stale");
  });

  it("mesma viagem de dois pontos: fica o mais perto da origem; sem origem, o primeiro na viagem", () => {
    // 28325259 é o ponto seguinte da 103 (8785485, 8º); partidas sintéticas a partir das reais.
    const dep = departuresFixture(DEP_FILGUEIRAS_2124);
    const t103 = dep.trips.find((t) => t.tripId === 8785485);
    if (!t103) throw new Error("103 ausente");
    const nextStop: StopDepartures = { ...dep, stopName: "seguinte", trips: [{ ...t103, stopSequence: 8 }] };
    const live = { [FILGUEIRAS_STOP]: dep, 28325259: nextStop };
    const q = { to: CENTRO, toRadiusM: 300 };

    const byOrder = run(query({ ...q, fromStops: [28325259, FILGUEIRAS_STOP] }), live);
    expect(option(byOrder, "103").boarding.stopId).toBe(FILGUEIRAS_STOP);

    const atNext = index.getStop(28325259);
    if (!atNext) throw new Error("ponto ausente");
    const byDistance = run(query({ ...q, from: atNext, fromStops: [28325259, FILGUEIRAS_STOP] }), live);
    expect(option(byDistance, "103").boarding.stopId).toBe(28325259);
    expect(byDistance.options.filter((o) => o.routeNumber === "103")).toHaveLength(1);
    expect(byDistance.boarding.candidates.find((c) => c.stopId === FILGUEIRAS_STOP)).toMatchObject({
      linesServing: 4,
      usedForBoarding: true,
    });
  });

  it("ponto candidato sem partidas ao vivo: resultado incompleto, com o ponto listado", () => {
    const r = run(query({ fromStops: [FILGUEIRAS_STOP, 28325460], to: CENTRO, toRadiusM: 300 }), {
      [FILGUEIRAS_STOP]: departuresFixture(DEP_FILGUEIRAS_2124),
    });
    expect(r.options).toHaveLength(4);
    expect(r.completeness).toMatchObject({ complete: false, failedStops: [28325460] });
    expect(r.boarding.candidates[1]).toMatchObject({ stopId: 28325460, live: "unavailable" });
  });
});
