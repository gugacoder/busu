import { describe, expect, it } from "vitest";
import {
  at,
  option,
  realDep,
  response,
  SAMPLE_JOURNEYS,
  SAMPLE_NOW,
  sampleEnded,
  sampleReal,
  sampleTable,
  tableDep,
} from "../src/journeys/sample-data.ts";
import { distanceM, formatDistance } from "../src/journeys/geo.ts";
import { isSavedJourney, readJourneys, saveJourneys } from "../src/journeys/saved.ts";
import {
  ageWords,
  buildJourneyView,
  GPS_FRESH_S,
  GPS_GONE_S,
  isExpired,
  shortStopName,
  stopsWords,
} from "../src/journeys/view.ts";

const journey = SAMPLE_JOURNEYS[0]!;
const SEC = 1000;
const MIN = 60 * SEC;

describe("as linhas do trajeto", () => {
  const nextOf = (v: ReturnType<typeof buildJourneyView>) =>
    v.lines.map((l) => `${l.line} ${l.next?.clock ?? "-"} depois ${l.following?.clock ?? "-"}`);

  it("cada linha aparece uma vez, com a próxima passagem dela e a seguinte, em ordem de quem passa antes", () => {
    const view = buildJourneyView(sampleReal(), journey, SAMPLE_NOW);
    expect(nextOf(view)).toEqual([
      "151 14:08 depois 16:20",
      "105 14:16 depois 15:30",
      "103 14:25 depois 16:00",
      "100 14:40 depois 21:21",
    ]);
  });

  it("linha que passa duas vezes antes das outras continua sendo uma linha só, e nenhuma some", () => {
    const r = response([
      option({ number: "105", name: "Centro / Filgueiras", deps: [tableDep(at("14:10")), tableDep(at("14:20")), tableDep(at("14:30"))] }),
      option({ number: "151", name: "Filgueiras", deps: [tableDep(at("21:53"))] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("05:31", 1), true)] }),
    ]);
    const view = buildJourneyView(r, journey, SAMPLE_NOW);
    expect(nextOf(view)).toEqual(["105 14:10 depois 14:20", "151 21:53 depois -", "100 05:31 depois -"]);
    expect(view.lines[0]!.departures.map((b) => b.clock)).toEqual(["14:10", "14:20", "14:30"]);
  });

  it("a mesma linha em dois pontos de embarque vira uma linha só", () => {
    const a = option({ number: "151", name: "Filgueiras", deps: [tableDep(at("14:30"))] });
    const b = { ...option({ number: "151", name: "Filgueiras", deps: [tableDep(at("14:10"))] }), id: "151:0:999" };
    const view = buildJourneyView(response([a, b]), journey, SAMPLE_NOW);
    expect(nextOf(view)).toEqual(["151 14:10 depois 14:30"]);
  });

  it("partida de tabela nunca tem pontos nem idade de GPS", () => {
    const view = buildJourneyView(sampleReal(), journey, SAMPLE_NOW);
    const table = view.lines.flatMap((l) => l.departures).filter((b) => b.state === "table");
    expect(table.length).toBeGreaterThan(0);
    for (const b of table) {
      expect(b.stopsAway).toBeNull();
      expect(b.gpsAgeS).toBeNull();
    }
    const real = view.lines[0]!.next!;
    expect(real.state).toBe("live");
    expect(real.stopsAway).toBe(5);
  });

  it('marca como "nova" a linha que não está entre as da pessoa', () => {
    const view = buildJourneyView(sampleReal(), journey, SAMPLE_NOW);
    expect(Object.fromEntries(view.lines.map((l) => [l.line, l.isNew]))).toEqual({
      "151": false,
      "100": false,
      "105": true,
      "103": true,
    });
  });

  it("diz onde embarca e onde cada linha deixa, com o nome do ponto encurtado", () => {
    const view = buildJourneyView(sampleReal(), journey, SAMPLE_NOW);
    const l151 = view.lines.find((l) => l.line === "151")!;
    const l105 = view.lines.find((l) => l.line === "105")!;
    expect(l151.boardingName).toBe("Rua Orlando Riani 336");
    expect([l151.next!.dropName, l151.next!.dropDistanceM]).toEqual(["Av. Barão do Rio Branco 2004", 270]);
    expect([l105.next!.dropName, l105.next!.dropDistanceM]).toEqual(["Av. Getúlio Vargas 501", 137]);
    expect(l151.variants).toEqual([{ headsign: "FILGUEIRAS", dropName: "Av. Barão do Rio Branco 2004", dropDistanceM: 270 }]);
  });

  it("a passagem que já passou há mais de um minuto sai, e a linha segue com a próxima dela", () => {
    const view = buildJourneyView(sampleReal(), journey, at("14:20"));
    expect(nextOf(view)).toEqual([
      "103 14:25 depois 16:00",
      "100 14:40 depois 21:21",
      "105 15:30 depois -",
      "151 16:20 depois 21:53",
    ]);
  });

  it("linha sem nenhuma passagem conhecida vai ao fim, sem sumir", () => {
    const r = response([
      option({ number: "151", name: "Filgueiras", deps: [] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("14:40"))] }),
    ]);
    const view = buildJourneyView(r, journey, SAMPLE_NOW);
    expect(view.lines.map((l) => [l.line, l.next?.clock ?? null])).toEqual([
      ["100", "14:40"],
      ["151", null],
    ]);
  });
});

describe("o que é do trajeto inteiro", () => {
  it("o último de hoje é o mais tarde entre todas as linhas", () => {
    const view = buildJourneyView(sampleReal(), journey, SAMPLE_NOW);
    expect(view.lastToday).toEqual({ line: "151", clock: "21:53" });
    expect(view.endedToday).toBe(false);
  });

  it("com linhas de hoje e uma só de amanhã, não acabou: a de amanhã vai ao fim", () => {
    const view = buildJourneyView(sampleTable(), journey, at("21:24"));
    expect(view.lines.map((l) => `${l.line} ${l.next!.clock} ${l.next!.tomorrow ? "amanhã" : "hoje"}`)).toEqual([
      "105 21:25 hoje",
      "103 21:44 hoje",
      "151 21:53 hoje",
      "100 05:31 amanhã",
    ]);
    expect(view.endedToday).toBe(false);
    expect(view.lastToday).toEqual({ line: "151", clock: "21:53" });
    expect(view.firstTomorrow).toEqual({ line: "105", clock: "04:14" });
  });

  it("quando não passa mais nada hoje, diz que acabou e qual é o primeiro de amanhã", () => {
    const view = buildJourneyView(sampleEnded(), journey, at("22:40"));
    expect(view.endedToday).toBe(true);
    expect(view.lastToday).toBeNull();
    expect(view.firstTomorrow).toEqual({ line: "105", clock: "04:14" });
  });

  it("sem linha nenhuma, não é 'acabou por hoje'", () => {
    expect(buildJourneyView(response([]), journey, SAMPLE_NOW).endedToday).toBe(false);
  });
});

describe("a idade do GPS, recalculada no aparelho", () => {
  const r = response([
    option({ number: "151", name: "Filgueiras", deps: [realDep(at("14:30"), { stopsAway: 5, gpsAtMs: SAMPLE_NOW - 40 * SEC })] }),
  ]);
  const busAt = (now: number) => buildJourneyView(r, journey, now).lines[0]!.next!;

  it("anda com o relógio do aparelho, não com o número que o servidor mandou", () => {
    expect(busAt(SAMPLE_NOW).gpsAgeS).toBe(40);
    expect(busAt(SAMPLE_NOW + 30 * SEC).gpsAgeS).toBe(70);
  });

  it("três degraus: presente, passado, sem sinal", () => {
    expect(busAt(SAMPLE_NOW).state).toBe("live");
    expect(busAt(SAMPLE_NOW + (GPS_FRESH_S - 40) * SEC).state).toBe("live");
    expect(busAt(SAMPLE_NOW + (GPS_FRESH_S - 39) * SEC).state).toBe("old");
    expect(busAt(SAMPLE_NOW + (GPS_GONE_S - 40) * SEC).state).toBe("old");
    expect(busAt(SAMPLE_NOW + (GPS_GONE_S - 39) * SEC).state).toBe("gone");
  });

  it("guarda a hora em que o ônibus foi visto, na hora de Juiz de Fora", () => {
    expect(busAt(SAMPLE_NOW + 3 * MIN).gpsClock).toBe("13:57");
  });

  it("em palavras", () => {
    expect(ageWords(4)).toBe("há 10 s");
    expect(ageWords(40)).toBe("há 40 s");
    expect(ageWords(54)).toBe("há 50 s");
    expect(ageWords(57)).toBe("há 1 min");
    expect(ageWords(60)).toBe("há 1 min");
    expect(ageWords(185)).toBe("há 3 min");
  });
});

describe("palavras e medidas", () => {
  it("pontos", () => {
    expect(stopsWords(5, false)).toBe("a 5 pontos");
    expect(stopsWords(1, false)).toBe("a 1 ponto");
    expect(stopsWords(0, true)).toBe("chegando");
  });

  it("nome de ponto", () => {
    expect(shortStopName("R. Orlando Riani 3804-3886 - Filgueiras")).toBe("R. Orlando Riani 3804");
    expect(shortStopName("Av Barao Do Rio Branco 5358 Santa Luzia Juiz de Fora - Minas Gerais")).toBe(
      "Av Barao Do Rio Branco 5358 Santa Luzia",
    );
    expect(shortStopName("MG-353 220")).toBe("MG-353 220");
  });

  it("distância", () => {
    const riani = { lat: -21.66901207, lng: -43.30947113 };
    const centro = { lat: -21.75901604, lng: -43.34794617 };
    expect(distanceM(riani, riani)).toBe(0);
    expect(Math.round(distanceM(riani, centro) / 100)).toBe(108); // uns 10,8 km em linha reta
    expect(formatDistance(4)).toBe("menos de 10 m");
    expect(formatDistance(23)).toBe("20 m");
    expect(formatDistance(648)).toBe("650 m");
    expect(formatDistance(1234)).toBe("1,2 km");
  });

  it("resposta guardada velha demais não vale mais", () => {
    expect(isExpired(sampleReal(), SAMPLE_NOW + 5 * 3600 * SEC)).toBe(false);
    expect(isExpired(sampleReal(), SAMPLE_NOW + 7 * 3600 * SEC)).toBe(true);
  });
});

describe("o trajeto guardado", () => {
  it("vai e volta do armazenamento do aparelho", () => {
    expect(readJourneys()).toEqual([]);
    saveJourneys(SAMPLE_JOURNEYS);
    expect(readJourneys()).toEqual(SAMPLE_JOURNEYS);
  });

  it("o que está estragado no armazenamento vira lista vazia, não erro", () => {
    localStorage.setItem("busu:trajetos", "{nao é json");
    expect(readJourneys()).toEqual([]);
    localStorage.setItem("busu:trajetos", JSON.stringify({ version: 1, journeys: [{ id: "x" }, SAMPLE_JOURNEYS[0]] }));
    expect(readJourneys()).toEqual([SAMPLE_JOURNEYS[0]]);
  });

  it("tem o formato combinado", () => {
    expect(isSavedJourney(SAMPLE_JOURNEYS[1])).toBe(true);
    expect(isSavedJourney({ ...SAMPLE_JOURNEYS[0], myLines: [151] })).toBe(false);
    expect(isSavedJourney({ ...SAMPLE_JOURNEYS[0], origin: { name: "x", lat: 1, lng: 2 } })).toBe(false);
  });
});
