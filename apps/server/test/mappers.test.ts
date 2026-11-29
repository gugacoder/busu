import { describe, expect, it } from "vitest";
import {
  mapDepartures,
  mapRoutes,
  mapTimetable,
  mapTripDetails,
} from "../src/source/mobilibus/mappers.ts";
import { MobilibusError } from "../src/source/mobilibus/errors.ts";
import { localStampToInstant, parseClockSeconds } from "../src/source/mobilibus/time.ts";
import { readFixture } from "./helpers.ts";

describe("routes", () => {
  const routes = mapRoutes(readFixture("routes.json"));

  it("o número da linha é o shortName, não o routeId", () => {
    const r151 = routes.find((r) => r.number === "151");
    expect(r151).toMatchObject({ id: 942353, number: "151", name: "Filgueiras" });
    expect(routes.find((r) => r.id === 151)).toBeUndefined();
    expect(routes.find((r) => r.number === "100")?.id).toBe(942275);
  });

  it("traz as 263 linhas", () => {
    expect(routes).toHaveLength(263);
  });
});

describe("timetable", () => {
  it("lista vazia (route_id errado, o número em vez do id) vira null", () => {
    expect(mapTimetable(readFixture("timetable-route-151-empty.json"))).toBeNull();
  });

  it("151: ida e volta, serviços e viagens", () => {
    const t = mapTimetable(readFixture("timetable-942353.json"));
    expect(t).not.toBeNull();
    expect(t).toMatchObject({ routeId: 942353, routeNumber: "151" });
    expect(t?.directions.map((d) => [d.directionId, d.label])).toEqual([
      [0, "Ida"],
      [1, "Volta"],
    ]);
    expect(t?.trips).toContainEqual({
      id: 8785783,
      name: "151 - Filgueiras",
      directionId: 0,
      variant: 1,
    });
    expect(t?.trips).toContainEqual({
      id: 8785782,
      name: "151 - Filgueiras",
      directionId: 1,
      variant: 2,
    });
  });

  it("hora acima de 24 na chegada fica acima de 86400", () => {
    const t = mapTimetable(readFixture("timetable-942353.json"));
    const volta = t?.directions.find((d) => d.directionId === 1);
    const sabado = volta?.services.find((s) => s.name === "Sábados");
    const last = sabado?.departures.at(-1);
    // saída 22:50, chegada "24:20"
    expect(last).toEqual({ departureSeconds: 22 * 3600 + 50 * 60, arrivalSeconds: 24 * 3600 + 20 * 60, variant: 2 });
    expect(last?.arrivalSeconds).toBeGreaterThan(86_400);
  });

  it("days tem 7 posições, domingo primeiro", () => {
    const t = mapTimetable(readFixture("timetable-942353.json"));
    const uteis = t?.directions[0]?.services.find((s) => s.name === "Dias úteis");
    expect(uteis?.days).toEqual([false, true, true, true, true, true, false]);
  });

  it("640 e 100 também convertem", () => {
    expect(mapTimetable(readFixture("timetable-942178.json"))?.routeNumber).toBe("640");
    expect(mapTimetable(readFixture("timetable-942275.json"))?.routeNumber).toBe("100");
  });
});

describe("trip-details", () => {
  const trip = mapTripDetails(readFixture("trip-details-8785782.json"), 8785782);

  it("o contrato não tem o shape", () => {
    expect(JSON.stringify(trip)).not.toContain("shape");
    expect(trip).not.toHaveProperty("shape");
  });

  it("pontos em ordem, com sequence base 1", () => {
    expect(trip.id).toBe(8785782);
    expect(trip.stops).toHaveLength(52);
    expect(trip.stops[0]).toMatchObject({ sequence: 1, secondsFromStart: 0 });
    expect(trip.stops.at(-1)?.sequence).toBe(52);
    expect(trip.stops.map((s) => s.sequence)).toEqual(trip.stops.map((_, i) => i + 1));
  });

  it("o carro: o Z de positionTime não é UTC, é hora de Brasília", () => {
    expect(trip.vehicles).toHaveLength(1);
    const v = trip.vehicles[0];
    // cru: "2026-11-28T20:27:11.000Z" (hora local) => 23:27:11 UTC de verdade
    expect(v?.positionAt).toBe("2026-11-28T23:27:11.000Z");
    expect(v).toMatchObject({
      vehicleId: "912",
      percentTravelled: 21,
      heading: 347,
      delaySeconds: 220,
      nextStopSequence: 13,
      scheduledStartSeconds: 20 * 3600 + 5 * 60,
    });
  });

  it("viagem sem carro tem vehicles vazio e serviços com horários em segundos", () => {
    const sem = mapTripDetails(readFixture("trip-details-8785783.json"), 8785783);
    expect(sem.vehicles).toEqual([]);
    expect(sem.stops).toHaveLength(50);
    expect(sem.services.find((s) => s.name === "Dias úteis")?.departureSeconds[0]).toBe(5 * 3600);
  });

  it("resposta sem a lista de pontos é erro tipado", () => {
    expect(() => mapTripDetails({ tripName: "x" }, 1)).toThrow(MobilibusError);
  });
});

describe("departures", () => {
  const stop = mapDepartures(readFixture("departures-28327063-2033.json"));
  const trip151 = stop.trips.find((t) => t.tripId === 8785782);

  it("hora do servidor vira instante UTC de verdade", () => {
    // 1795908801811 ms = 28/11/2026 20:33:21 em Brasília
    expect(stop.serverTime).toBe("2026-11-28T23:33:21.811Z");
  });

  it("filtra por linha pelo shortName; routeId continua disponível", () => {
    expect(trip151).toMatchObject({
      routeNumber: "151",
      routeId: 942353,
      directionId: 1,
      stopSequence: 25, // base 1: posição do ponto na viagem
    });
  });

  it("a partida com vehicleId é real; sem vehicleId é tabela", () => {
    const [first, second] = trip151?.departures ?? [];
    expect(first?.kind).toBe("real");
    expect(first).toMatchObject({
      feedId: "1329653_S_6_1",
      secondsOfDay: 20 * 3600 + 43 * 60 + 50,
      nextDay: false,
    });
    expect(first?.vehicle).toEqual({
      vehicleId: "912",
      gpsAt: "2026-11-28T23:32:51.811Z",
      positionAgeSeconds: 30,
      bearing: 354,
      nextStopSequence: 17,
      delaySeconds: 0,
    });
    expect(second?.kind).toBe("table");
    expect(second?.vehicle).toBeNull();
  });

  it("pontos até o carro chegar = stopSequence da viagem - stopSequence da partida real", () => {
    const real = trip151?.departures.find((d) => d.kind === "real");
    expect((trip151?.stopSequence ?? 0) - (real?.vehicle?.nextStopSequence ?? 0)).toBe(8);
  });

  it("nextDay marca amanhã, inclusive passagem depois da meia-noite", () => {
    const t101 = stop.trips.find((t) => t.routeNumber === "101" && t.directionId === 1);
    const afterMidnight = t101?.departures.find((d) => d.feedId === "857022_S_13_1");
    // cru: "00:37:49" com nextDay true
    expect(afterMidnight).toMatchObject({ secondsOfDay: 37 * 60 + 49, nextDay: true, kind: "table" });
    const today = trip151?.departures.filter((d) => !d.nextDay);
    const tomorrow = trip151?.departures.filter((d) => d.nextDay);
    expect(today).toHaveLength(2);
    expect(tomorrow).toHaveLength(2);
  });

  it("aceita hora 24:xx na partida como depois da meia-noite", () => {
    const converted = mapDepartures({
      stopName: "x",
      time: 0,
      trips: [
        {
          tripId: 1,
          headsign: "h",
          directionId: 0,
          routeId: 2,
          shortName: "9",
          longName: "n",
          stopSequence: 1,
          departures: [{ tripFeedId: "f", time: "24:10:05", nextDay: false }],
        },
      ],
    });
    expect(converted.trips[0]?.departures[0]).toMatchObject({ secondsOfDay: 10 * 60 + 5, nextDay: true });
  });

  it("a mesma viagem pode aparecer com stopSequence diferente por variante (100)", () => {
    const board = mapDepartures(readFixture("departures-28325262-2029.json"));
    const seqs = board.trips
      .filter((t) => t.routeNumber === "100")
      .map((t) => [t.tripId, t.stopSequence]);
    expect(seqs).toContainEqual([8785532, 3]);
    expect(seqs).toContainEqual([8785533, 2]);
  });

  it("resposta sem trips é erro tipado", () => {
    expect(() => mapDepartures({ stopName: "x", time: 1 })).toThrow(MobilibusError);
  });

  it("as fixtures do ponto da Rio Branco (766 com carro) convertem", () => {
    const board = mapDepartures(readFixture("departures-28324825-2131.json"));
    expect(board.trips).toHaveLength(102);
    const t766 = board.trips.find((t) => t.tripId === 8785647);
    expect(t766?.departures[0]?.kind).toBe("real");
  });
});

describe("tempo", () => {
  it("parseClockSeconds aceita HH:MM, HH:MM:SS e hora acima de 24", () => {
    expect(parseClockSeconds("05:00", "t")).toBe(18_000);
    expect(parseClockSeconds("20:43:50", "t")).toBe(74_630);
    expect(parseClockSeconds("24:25", "t")).toBe(87_900);
    expect(() => parseClockSeconds("abc", "t")).toThrow(MobilibusError);
  });

  it("localStampToInstant converte hora de Brasília (com Z mentiroso) para UTC", () => {
    expect(localStampToInstant("2026-11-28T20:27:11.000Z", -3, "t")).toBe("2026-11-28T23:27:11.000Z");
    // virada de dia: 22:00 local já é 01:00 UTC do dia seguinte
    expect(localStampToInstant("2026-11-28T22:00:00.000Z", -3, "t")).toBe("2026-11-29T01:00:00.000Z");
  });
});
