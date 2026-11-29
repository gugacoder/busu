import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import {
  normalizeStreet,
  normalizeText,
  parseStopName,
  streetGroupKey,
} from "../src/places/neighborhood.ts";
import { createPlaceService } from "../src/places/service.ts";
import { createTripLines, loadTripLinesFromCache } from "../src/places/trip-lines.ts";
import type {
  DestinationDto,
  DestinationsResponse,
  PlacesErrorResponse,
  PlacesSearchResponse,
  StopsNearResponse,
} from "../src/places/contract.ts";
import { mapRoutes, mapTimetable } from "../src/source/mobilibus/mappers.ts";
import type { RouteTimetable } from "../src/source/mobilibus/contract.ts";
import { ALL_TRIPS, FILGUEIRAS_STOP, RIO_BRANCO_RIGHT_SIDE, fixtureIndex } from "./journeys-fixtures.ts";
import { readFixture } from "./helpers.ts";

const routes = mapRoutes(readFixture("routes.json"));
const timetables = ["timetable-942178.json", "timetable-942275.json", "timetable-942353.json"].map(
  (f) => mapTimetable(readFixture(f)) as RouteTimetable,
);
const lines = createTripLines(timetables, routes);
const index = fixtureIndex();
const service = createPlaceService({ index, lines });
const app = createApp({ places: service });

async function get<T>(path: string): Promise<{ status: number; body: T }> {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as T };
}

const names = (list: DestinationDto[]) => list.map((d) => d.name);
const dest = (r: DestinationsResponse, name: string): DestinationDto => {
  const found = r.destinations.find((d) => d.name === name);
  if (!found) throw new Error(`bairro ${name} não está na resposta: ${names(r.destinations).join(", ")}`);
  return found;
};

describe("regra de bairro (parseStopName)", () => {
  const parse = (name: string) => parseStopName(name);

  it("nível 1: o que vem entre ' - ' e ' Juiz de Fora'", () => {
    expect(parse("Rua Manoel Teixeira Salgado 46-270 - Filgueiras Juiz de Fora - MG Brasil")).toEqual({
      neighborhood: "Filgueiras",
      level: 1,
      street: "Rua Manoel Teixeira Salgado",
    });
    expect(parse("Av. Brasil 410 - Mariano Procópio Juiz de Fora - MG Brasil").neighborhood).toBe(
      "Mariano Procópio",
    );
  });

  it("nível 1 pega o último trecho quando o nome do ponto tem outro ' - ' (condomínio)", () => {
    const p = parse("Condomínio Edifício Residencial Passos - R. Belmiro Braga 320 - Passos Juiz de Fora - MG 36026-490 Brasil");
    expect(p).toMatchObject({ neighborhood: "Passos", level: 1, street: "R. Belmiro Braga" });
  });

  it("rejeita sigla de rodovia como bairro (MG-353)", () => {
    const p = parse("MG-353 220 - Grama Juiz de Fora - MG Brasil");
    expect(p.neighborhood).toBe("Grama");
    expect(p.street).toBe("MG-353");
    // o caso difícil do documento: o texto antes do hífen não pode virar bairro
    expect(parse("MG-353 Juiz de Fora - MG Brasil")).toMatchObject({ neighborhood: null, level: null, street: "MG-353" });
    expect(parse("Rua X 10 - 353 Juiz de Fora - MG").neighborhood).toBeNull();
    expect(parse("Rua X 10 - MG-353 Juiz de Fora - MG").neighborhood).toBeNull();
  });

  it("rejeita número e texto que começa com dígito", () => {
    expect(parse("Rua Y 5 - 1219 Juiz de Fora - MG").neighborhood).toBeNull();
    expect(parse("Rua Y 5 - 6076 Juiz de Fora - MG").neighborhood).toBeNull();
    expect(parse("Rua Y 5 - 12-3 Juiz de Fora - MG").neighborhood).toBeNull();
    expect(parse("Rua Y 5 - 7 de Setembro Juiz de Fora - MG").neighborhood).toBeNull();
  });

  it("nível 2: entre o número do endereço e 'Juiz de Fora'", () => {
    expect(parse("Av Barao Do Rio Branco 5358 Santa Luzia Juiz de Fora - Minas Gerais")).toEqual({
      neighborhood: "Santa Luzia",
      level: 2,
      street: "Av Barao Do Rio Branco",
    });
    expect(parse("Avenida Presidente Getúlio Vargas 887 Centro Juiz de Fora - Minas Gerais 36062 Brasil")).toMatchObject({
      neighborhood: "Centro",
      level: 2,
    });
  });

  it("nível 3: sem bairro, devolve null e ainda dá o logradouro", () => {
    expect(parse("Av Barão do Rio Branco 5694-6076 Juiz de Fora - MG")).toEqual({
      neighborhood: null,
      level: null,
      street: "Av Barão do Rio Branco",
    });
    expect(parse("Rua Agulhas Negras 2-236 Juiz de Fora - MG Brasil").neighborhood).toBeNull();
  });

  it("aceita o bairro antes de ' MG' quando a cidade foi omitida", () => {
    expect(parse("Estrada Elias José Mockdeci 416-956 - Barreira do Triunfo MG Brasil")).toMatchObject({
      neighborhood: "Barreira do Triunfo",
      level: 1,
      street: "Estrada Elias José Mockdeci",
    });
  });

  it("não toma 'Universidade Federal de Juiz de Fora' por um bairro 'Universidade Federal de'", () => {
    const p = parse("Via Local 1660-1850 - Universidade Federal de Juiz de Fora - Ufjf São Pedro Juiz de Fora - MG Brasil");
    expect(p.neighborhood).not.toBe("Universidade Federal de");
  });

  it("normaliza acento e caixa para agrupar grafias", () => {
    expect(normalizeText("Santa Efigênia")).toBe(normalizeText("SANTA EFIGENIA"));
    expect(normalizeStreet("Av Barao Do Rio Branco")).toBe(normalizeStreet("Avenida Barão do Rio Branco"));
    expect(normalizeStreet("R. Belmiro Braga")).toBe("rua belmiro braga");
  });

  it("ruas de nome curto ('Rua A') só agrupam junto do bairro", () => {
    expect(streetGroupKey("Rua A", "nova era")).toBe("rua a (nova era)");
    expect(streetGroupKey("Rua A", null)).toBeNull();
    expect(streetGroupKey("Rua Belmiro Braga", null)).toBe("rua belmiro braga");
  });

  it("nos nomes reais das fixtures, quase todo ponto dá bairro e nenhum dá número ou sigla", () => {
    const all = [...new Map(ALL_TRIPS.flatMap((t) => t.stops).map((s) => [s.id, s.name])).values()];
    const parsed = all.map(parseStopName);
    const withNeighborhood = parsed.filter((p) => p.neighborhood);
    expect(withNeighborhood.length / all.length).toBeGreaterThan(0.85);
    for (const p of withNeighborhood) {
      expect(p.neighborhood).not.toMatch(/^\d/);
      expect(p.neighborhood).not.toMatch(/^[A-Z]{2}-\d/);
    }
  });
});

describe("mapa viagem -> linha", () => {
  it("liga cada viagem das tabelas à linha, com o nome de `routes`", () => {
    expect(lines.get(8785783)).toMatchObject({ number: "151", name: "Filgueiras", directionId: 0 });
    expect(lines.get(8785191)).toMatchObject({ number: "640", directionId: 0 });
    expect(lines.get(1)).toBeUndefined();
    expect(lines.tripCount).toBe(timetables.reduce((n, t) => n + t.trips.length, 0));
  });

  it("é reconstruído do cache (tabelas e routes), inclusive vencidos", async () => {
    const store = createMemoryStore();
    await store.set("routes", { value: routes, storedAt: 1 });
    for (const t of timetables) await store.set(`timetable-${t.routeId}`, { value: t, storedAt: 1 });
    await store.set("trip-details-1", { value: { id: 1 }, storedAt: 1 });
    const loaded = await loadTripLinesFromCache(store);
    expect(loaded.tripCount).toBe(lines.tripCount);
    expect(loaded.get(8785782)).toMatchObject({ number: "151", name: "Filgueiras" });
  });
});

describe("GET /api/stops/near", () => {
  it("perto do ponto 28325262 aparecem ele e o do outro lado, com as linhas e os destinos", async () => {
    const stop = index.getStop(FILGUEIRAS_STOP)!;
    const { status, body } = await get<StopsNearResponse>(`/api/stops/near?at=${stop.lat},${stop.lng}`);
    expect(status).toBe(200);
    expect(body.radiusM).toBe(150);
    expect(body.stops.length).toBeGreaterThanOrEqual(2);
    const [own, other] = body.stops;
    expect(own).toMatchObject({ id: FILGUEIRAS_STOP, distanceM: 0, neighborhood: "Filgueiras" });
    expect(other!.distanceM).toBeGreaterThan(0);
    expect(other!.distanceM).toBeLessThanOrEqual(150);
    // do mais perto ao mais longe
    const distances = body.stops.map((s) => s.distanceM);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));

    const line = (s: typeof own, n: string) => s!.lines.find((l) => l.number === n);
    // deste lado a 151 segue para Passos; do outro, para Filgueiras
    expect(line(own, "151")!.headings.map((h) => h.destination)).toEqual(["Passos"]);
    expect(line(other, "151")!.headings.map((h) => h.destination)).toEqual(["Filgueiras"]);
    expect(line(own, "151")!.headings[0]!.stopsToEnd).toBe(40);
    expect(line(own, "151")!.name).toBe("Filgueiras");
  });

  it("towards: próximos bairros depois do ponto, sem o do próprio ponto", async () => {
    const stop = index.getStop(FILGUEIRAS_STOP)!;
    const { body } = await get<StopsNearResponse>(`/api/stops/near?at=${stop.lat},${stop.lng}`);
    const [own, other] = body.stops;
    expect(own!.towards.length).toBeGreaterThan(0);
    expect(own!.towards.length).toBeLessThanOrEqual(3);
    // os 7 primeiros bairros no caminho para o Centro (o Centro em si vem mais adiante)
    expect(own!.towards.every((t) => t.lineCount >= 1)).toBe(true);
    expect(own!.towards.map((t) => t.name)).not.toContain("Filgueiras");
    const counts = own!.towards.map((t) => t.lineCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    // do outro lado só restam pontos do próprio Filgueiras até o fim da viagem: nada a mostrar
    expect(other!.towards).toEqual([]);
  });

  it("uma linha com várias variantes aparece uma vez, com os destinos distintos", async () => {
    const stop = index.getStop(FILGUEIRAS_STOP)!;
    const { body } = await get<StopsNearResponse>(`/api/stops/near?at=${stop.lat},${stop.lng}&radius=10`);
    expect(body.stops.map((s) => s.id)).toEqual([FILGUEIRAS_STOP]);
    const hundred = body.stops[0]!.lines.filter((l) => l.number === "100");
    expect(hundred).toHaveLength(1);
    const destinations = hundred[0]!.headings.map((h) => h.destination);
    expect(new Set(destinations).size).toBe(destinations.length);
    expect(destinations).toContain("Santa Luzia");
    expect(destinations.length).toBeGreaterThanOrEqual(2);
  });

  it("viagem sem linha conhecida aparece com o nome da viagem e sem número", () => {
    const semLinhas = createPlaceService({ index, lines: createTripLines() });
    const stop = index.getStop(FILGUEIRAS_STOP)!;
    const res = semLinhas.near(stop, 10);
    const first = res.stops[0]!.lines;
    expect(first.length).toBeGreaterThan(0);
    for (const l of first) expect(l.number).toBeNull();
    expect(first.some((l) => l.name === "151 - Filgueiras")).toBe(true);
  });

  it("valida o pedido, em português", async () => {
    const cases: [string, RegExp][] = [
      ["/api/stops/near", /Falta a posição/],
      ["/api/stops/near?at=abc", /latitude,longitude/],
      ["/api/stops/near?at=-21.7,-43.3&radius=1001", /até 1000/],
      ["/api/stops/near?at=-21.7,-43.3&radius=0", /maior que 0/],
      ["/api/stops/near?at=-21.7,-43.3&radius=x", /metros/],
      ["/api/stops/near?at=95,-43.3", /fora do mapa/],
    ];
    for (const [path, message] of cases) {
      const { status, body } = await get<PlacesErrorResponse>(path);
      expect(status, path).toBe(400);
      expect(body.error, path).toMatch(message);
    }
  });

  it("sem serviço de lugares responde 503", async () => {
    const res = await createApp().request("/api/stops/near?at=-21.7,-43.3");
    expect(res.status).toBe(503);
  });
});

describe("GET /api/destinations", () => {
  it("do ponto 28325262: 'Centro' e os bairros finais, com as linhas certas", async () => {
    const { status, body } = await get<DestinationsResponse>(`/api/destinations?fromStops=${FILGUEIRAS_STOP}`);
    expect(status).toBe(200);
    expect(body.origin.stopIds).toEqual([FILGUEIRAS_STOP]);
    const centro = dest(body, "Centro");
    expect(centro.kind).toBe("neighborhood");
    // a 100 e a 151 passam pelo Centro; as outras viagens das fixtures não têm tabela (sem número)
    expect(centro.lines.map((l) => l.number)).toEqual(expect.arrayContaining(["100", "151"]));
    expect(dest(body, "Passos").lines.map((l) => l.number)).toEqual(["151"]);
    expect(dest(body, "Santa Luzia").lines.map((l) => l.number)).toContain("100");
    expect(centro.boardings).toHaveLength(1);
    expect(centro.boardings[0]!.stopId).toBe(FILGUEIRAS_STOP);
    expect(centro.boardings[0]!.lines.every((l) => l.order >= 1)).toBe(true);
    // a coordenada é de um ponto do bairro
    const reps = index.stopsNear(centro, 1);
    expect(reps).toHaveLength(1);
    expect(centro.stopCount).toBeGreaterThan(1);
  });

  it("não traz o bairro de embarque nem bairro que só exista ANTES do ponto", async () => {
    const { body: fil } = await get<DestinationsResponse>(`/api/destinations?fromStops=${FILGUEIRAS_STOP}`);
    expect(names(fil.destinations)).not.toContain("Filgueiras");

    // 640 ida: embarca no meio da viagem; os bairros dos pontos anteriores não podem aparecer para a 640
    const trip = index.getTrip(8785191)!;
    const boarding = trip.stops[9]!;
    const hood = (stopName: string) => parseStopName(stopName).neighborhood ?? parseStopName(stopName).street;
    const before = new Set(trip.stops.slice(0, 9).map((s) => normalizeText(hood(s.name) ?? "")));
    const after = new Set(trip.stops.slice(10).map((s) => normalizeText(hood(s.name) ?? "")));
    const onlyBefore = [...before].filter((n) => n && !after.has(n) && n !== normalizeText(hood(boarding.name) ?? ""));
    expect(onlyBefore.length).toBeGreaterThan(0);

    const { body } = await get<DestinationsResponse>(`/api/destinations?fromStops=${boarding.id}`);
    const served640 = body.destinations.filter((d) => d.lines.some((l) => l.number === "640"));
    expect(served640.length).toBeGreaterThan(0);
    for (const d of served640) {
      // o grupo da 640 vem de pontos depois do embarque (a 640 tem outras viagens que passam neste ponto?)
      expect(onlyBefore).not.toContain(normalizeText(d.name));
    }
  });

  it("do ponto 28324825 aparece o bairro do terminal da 640", async () => {
    const { body } = await get<DestinationsResponse>(`/api/destinations?fromStops=${RIO_BRANCO_RIGHT_SIDE}`);
    const trip640 = index.getTrip(8785190)!;
    expect(trip640.stops.some((s) => s.id === RIO_BRANCO_RIGHT_SIDE)).toBe(true);
    const terminal = trip640.stops.at(-1)!;
    const terminalName = parseStopName(terminal.name).neighborhood!;
    const found = body.destinations.find((d) => d.lines.some((l) => l.number === "640"));
    expect(found).toBeDefined();
    const terminalGroup = body.destinations.find((d) => normalizeText(d.name) === normalizeText(terminalName));
    expect(terminalGroup, `terminal ${terminalName}`).toBeDefined();
    expect(terminalGroup!.lines.map((l) => l.number)).toContain("640");
    // a 640 nunca volta a bairros que só vêm antes do embarque: todas as ordens são >= 1
    for (const d of body.destinations) expect(d.order).toBeGreaterThanOrEqual(1);
  });

  it("o Centro traz as ruas depois do embarque, com linhas e coordenada", async () => {
    const { body } = await get<DestinationsResponse>(`/api/destinations?fromStops=${FILGUEIRAS_STOP}`);
    const centro = dest(body, "Centro");
    const street = (n: string) => centro.streets.find((x) => x.name === n);
    const rb = street("Avenida Barão do Rio Branco");
    const gv = street("Avenida Getúlio Vargas");
    expect(rb?.lines.map((l) => l.number)).toEqual(expect.arrayContaining(["151", "100"]));
    // nas fixtures as viagens da Getúlio Vargas (103/105 no cache real) não têm tabela: sem número
    expect(gv?.lines.length).toBeGreaterThanOrEqual(2);
    expect([rb!.lat, rb!.lng]).not.toEqual([gv!.lat, gv!.lng]);
    expect(rb!.stopCount).toBeGreaterThan(0);
    for (const x of centro.streets) expect(index.stopsNear(x, 1)).toHaveLength(1);
    const counts = centro.streets.map((x) => x.lines.length);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    for (const d of body.destinations.filter((d) => d.kind === "street")) expect(d.streets).toEqual([]);
  });

  it("order=path segue o caminho e põe as ruas no fim; sem o parâmetro nada muda", async () => {
    const base = `/api/destinations?fromStops=${FILGUEIRAS_STOP}`;
    const { body: def } = await get<DestinationsResponse>(base);
    const { body: byLines } = await get<DestinationsResponse>(`${base}&order=lines`);
    expect(names(byLines.destinations)).toEqual(names(def.destinations));
    const { body: path } = await get<DestinationsResponse>(`${base}&order=path`);
    expect(names(path.destinations).sort()).toEqual(names(def.destinations).sort());
    const kinds = path.destinations.map((d) => d.kind);
    const firstStreet = kinds.indexOf("street");
    if (firstStreet >= 0) expect(kinds.slice(firstStreet).every((k) => k === "street")).toBe(true);
    const hoods = path.destinations.filter((d) => d.kind === "neighborhood");
    for (let i = 1; i < hoods.length; i++) {
      const a = hoods[i - 1]!;
      const b = hoods[i]!;
      expect(a.order <= b.order).toBe(true);
      if (a.order === b.order) expect(a.lines.length >= b.lines.length).toBe(true);
    }
  });

  it("order inválido dá 400, em português", async () => {
    const { status, body } = await get<PlacesErrorResponse>(`/api/destinations?fromStops=${FILGUEIRAS_STOP}&order=x`);
    expect(status).toBe(400);
    expect(body.error).toMatch(/"order" deve ser/);
  });

  it("ordena por mais linhas e, em empate, pela ordem no caminho", async () => {
    const { body } = await get<DestinationsResponse>(`/api/destinations?fromStops=${FILGUEIRAS_STOP}`);
    for (let i = 1; i < body.destinations.length; i++) {
      const a = body.destinations[i - 1]!;
      const b = body.destinations[i]!;
      expect(a.lines.length >= b.lines.length).toBe(true);
      if (a.lines.length === b.lines.length) expect(a.order <= b.order).toBe(true);
    }
  });

  it("num lugar de dois lados da rua, mostra os bairros dos dois sentidos e de qual ponto se parte", async () => {
    const stop = index.getStop(RIO_BRANCO_RIGHT_SIDE)!;
    const { body } = await get<DestinationsResponse>(`/api/destinations?from=${stop.lat},${stop.lng}&fromRadius=400`);
    const wrongSide = 28324578;
    expect(body.origin.stopIds).toEqual(expect.arrayContaining([RIO_BRANCO_RIGHT_SIDE, wrongSide]));
    const boardedAt = (id: number) => body.destinations.filter((d) => d.boardings.some((b) => b.stopId === id));
    expect(boardedAt(RIO_BRANCO_RIGHT_SIDE).length).toBeGreaterThan(0);
    expect(boardedAt(wrongSide).length).toBeGreaterThan(0);
    // os dois lados vão a lugares diferentes: há bairro que só um deles alcança
    expect(boardedAt(RIO_BRANCO_RIGHT_SIDE).length).not.toBe(body.destinations.length);
    // cada embarque diz suas linhas e a ordem no caminho
    const any = body.destinations.find((d) => d.boardings.length === 1)!;
    expect(any.boardings[0]!.stopName).toBeTruthy();
    expect(any.boardings[0]!.lines[0]!.order).toBeGreaterThanOrEqual(1);
  });

  it("valida o pedido, em português", async () => {
    const cases: [string, RegExp][] = [
      ["/api/destinations", /Falta a origem/],
      ["/api/destinations?fromStops=abc", /lista de números/],
      ["/api/destinations?fromStops=1,,2", /lista de números/],
      [`/api/destinations?fromStops=${Array.from({ length: 31 }, (_, i) => i + 1).join(",")}`, /no máximo 30/],
      ["/api/destinations?from=x", /latitude,longitude/],
      ["/api/destinations?from=-21.7,-43.3&fromRadius=5000", /até 2000/],
    ];
    for (const [path, message] of cases) {
      const { status, body } = await get<PlacesErrorResponse>(path);
      expect(status, path).toBe(400);
      expect(body.error, path).toMatch(message);
    }
  });

  it("ponto desconhecido dá lista vazia, não erro", async () => {
    const { status, body } = await get<DestinationsResponse>("/api/destinations?fromStops=999");
    expect(status).toBe(200);
    expect(body).toEqual({ origin: { stopIds: [] }, destinations: [] });
  });
});

describe("GET /api/places/search", () => {
  const search = (q: string, extra = "") =>
    get<PlacesSearchResponse>(`/api/places/search?q=${encodeURIComponent(q)}${extra}`);

  it("'rodov' acha a ponta da linha 640", async () => {
    const { status, body } = await search("rodov");
    expect(status).toBe(200);
    const ends = body.results.filter((r) => r.kind === "line-end" && r.subtitle.startsWith("ponta da linha 640"));
    expect(ends.length).toBeGreaterThanOrEqual(1);
    const terminalToward = index.getTrip(8785191)!.stops.at(-1)!;
    expect(ends.some((e) => e.lat === terminalToward.lat && e.lng === terminalToward.lng)).toBe(true);
    // a ponta cujo nome começa com o texto vem antes das rodovias
    const firstEnd = body.results.findIndex((r) => r.kind === "line-end" && r.subtitle.startsWith("ponta da linha 640"));
    const firstStreet = body.results.findIndex((r) => r.kind === "street");
    if (firstStreet >= 0) expect(firstEnd).toBeLessThan(firstStreet);
  });

  it("'centro' acha o bairro", async () => {
    const { body } = await search("centro");
    expect(body.results[0]).toMatchObject({ kind: "neighborhood", name: "Centro" });
    expect(body.results[0]!.subtitle).toMatch(/^bairro · \d+ pontos$/);
  });

  it("'rio branco' acha a rua, mesmo escrito sem acento", async () => {
    const { body } = await search("rio branco");
    const street = body.results.find((r) => r.kind === "street");
    expect(street).toBeDefined();
    expect(street!.name).toMatch(/Rio Branco/);
    expect(street!.name).toMatch(/Barão/); // a forma com acento
    expect(street!.subtitle).toMatch(/^rua · /);
    const upper = await search("RIO BRANCO");
    expect(upper.body.results).toEqual(body.results);
  });

  it("agrupa 'Barao Do Rio Branco' e 'Barão do Rio Branco' numa rua só", async () => {
    const { body } = await search("barao do rio branco", "&limit=25");
    expect(body.results.filter((r) => r.kind === "street")).toHaveLength(1);
  });

  it("sem resultado: lista vazia, não erro", async () => {
    const { status, body } = await search("zzzzqqq");
    expect(status).toBe(200);
    expect(body.results).toEqual([]);
  });

  it("respeita o limite (padrão 8)", async () => {
    expect((await search("rua")).body.results.length).toBeLessThanOrEqual(8);
    expect((await search("rua", "&limit=3")).body.results).toHaveLength(3);
  });

  it("texto curto ou limite inválido dá 400, em português", async () => {
    for (const path of ["/api/places/search", "/api/places/search?q=", "/api/places/search?q=a", "/api/places/search?q=%20a%20"]) {
      const { status, body } = await get<PlacesErrorResponse>(path);
      expect(status, path).toBe(400);
      expect(body.error, path).toMatch(/pelo menos 2 letras/);
    }
    for (const limit of ["0", "26", "x", "2.5"]) {
      const { status, body } = await get<PlacesErrorResponse>(`/api/places/search?q=centro&limit=${limit}`);
      expect(status, limit).toBe(400);
      expect(body.error).toMatch(/inteiro de 1 a 25/);
    }
  });
});
