import { act, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geocodeUrl } from "../src/api/geocode.ts";
import type { JourneyResponse, RealDepartureDto } from "../src/api/journeys-types.ts";
import { clearPlacesCache, destinationsUrl, stopsNearUrl } from "../src/api/places.ts";
import type { PlaceResultDto, StopsNearResponse } from "../src/api/places-types.ts";
import { App } from "../src/app.tsx";
import { readDraft } from "../src/journeys/draft.ts";
import {
  buildExploreResult,
  headsTo,
  splitByBoarding,
  stopSense,
  towardsSense,
  exploreJourney,
  exploreQuery,
  houseNumber,
  placeTitle,
  radiusCovering,
  readExplore,
  readRecent,
  RECENT_KEY,
  rememberPlace,
  stopsAlongStreet,
  streetKey,
} from "../src/journeys/explore.ts";
import { locationStore } from "../src/journeys/geo.ts";
import { readJourneys } from "../src/journeys/saved.ts";
import { buildJourneyView } from "../src/journeys/view.ts";
import type { PinMapOptions } from "../src/places/leaflet-map.ts";
import { readSavedPlaces, removeSavedPlace, renameSavedPlace, SAVED_PLACES_KEY, savePlace } from "../src/places/saved-places.ts";
import { navigate, syncPathFromLocation } from "../src/router/router.tsx";
// respostas REAIS do servidor, gravadas em 29/11/2026
import destinationsJson from "./fixtures/explore/destinations-28324825.json";
// Rio Branco → rodoviária, pontos a até 300 m: 3 candidatos, 1 ponto de embarque, 7 linhas
import journeysJson from "./fixtures/explore/journeys-rio-branco-rodoviaria.json";
// o mesmo, com pontos a até 400 m: 9 candidatos, 3 pontos de embarque, 81 linhas
import journeysWideJson from "./fixtures/explore/journeys-rio-branco-rodoviaria-r400.json";
// a busca ANTIGA (nomes do cadastro dos ônibus): não alimenta mais as caixas; fica para as contas de explore.ts
import searchRodovi from "./fixtures/explore/search-rodovi.json";
import nearJson from "./fixtures/explore/stops-near-rio-branco-300.json";
// respostas REAIS de /api/geocode (o servidor do app perguntando ao OpenStreetMap), gravadas em 29/11/2026
import geoRuaExemplo from "./fixtures/geocode/rua-do-exemplo.json";
import geoRodoviaria from "./fixtures/geocode/rodoviaria.json";
import geoHalfeld from "./fixtures/geocode/rua-halfeld.json";
// Rua do Exemplo → Rua Halfeld: resposta gravada de /api/journeys, da mesma data. "Rua do Exemplo" é um lugar
// fictício: o nome, as coordenadas e os pontos em volta dela foram trocados nas fixtures `rua-do-exemplo*`
import journeysExemploJson from "./fixtures/geocode/journeys-rua-do-exemplo-halfeld.json";
// 600 m em volta do meio da Av. Barão do Rio Branco (o que a busca devolve)
import nearStreetJson from "./fixtures/explore/stops-near-rio-branco-street-600.json";

/** O Leaflet não entra nos testes: no lugar do mapa, um registro do que a tela pediu a ele. */
const maps = vi.hoisted(() => [] as { options: PinMapOptions; stops: unknown[]; destroyed: boolean }[]);
vi.mock("../src/places/leaflet-map.ts", () => ({
  createPinMap: (_el: HTMLElement, options: PinMapOptions) => {
    const map = { options, stops: [] as unknown[], destroyed: false };
    maps.push(map);
    return {
      setStops: (stops: readonly unknown[]) => {
        map.stops = [...stops];
      },
      destroy: () => {
        map.destroyed = true;
      },
    };
  },
}));

const real = journeysJson as unknown as JourneyResponse;
const journeysExemplo = journeysExemploJson as unknown as JourneyResponse;
const wide = journeysWideJson as unknown as JourneyResponse;
const nearStreet = nearStreetJson as unknown as StopsNearResponse;
const NOW = Date.parse(real.generatedAt);
const DE = "-21.76205254,-43.34960556";
const PARA = "-21.73820496,-43.37425613";
const URL_OK = `/explorar?de=${DE}&deNome=Rio+Branco&para=${PARA}&paraNome=Rodovi%C3%A1ria`;
const journeysUrl = (fromRadius = 250, toRadius = 400) => `/api/journeys?from=${DE}&to=${PARA}&fromRadius=${fromRadius}&toRadius=${toRadius}`;
const JOURNEYS = journeysUrl();
const SEC = 1000;
// o meio da Rua do Exemplo (lugar fictício) e o meio da Rua Halfeld, como o OpenStreetMap o dá
const RUA_EXEMPLO = "-21.639758,-43.26857";
const HALFELD = "-21.761348,-43.349607";
const JOURNEYS_EH = `/api/journeys?from=${RUA_EXEMPLO}&to=${HALFELD}&fromRadius=250&toRadius=400`;
const URL_EH = `/explorar?de=${RUA_EXEMPLO}&deNome=Rua+do+Exemplo&para=${HALFELD}&paraNome=Rua+Halfeld`;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A resposta real, com a 640 trocada por um ônibus de verdade a 3 pontos. */
function withRealBus(): JourneyResponse {
  const r = clone(real);
  const o = r.options.find((x) => x.routeNumber === "640")!;
  const dep: RealDepartureDto = {
    ...o.next!,
    kind: "real",
    vehicleId: "257",
    stopsAway: 3,
    atOrPastBoarding: false,
    gpsAt: new Date(NOW - 20 * SEC).toISOString(),
    gpsAgeSeconds: 20,
  };
  o.next = dep;
  o.today[0] = dep;
  o.hasRealVehicle = true;
  return r;
}
const incomplete = (): JourneyResponse => ({
  ...clone(real),
  options: clone(real).options.slice(0, 2),
  completeness: { complete: false, missingTrips: 40, failedStops: [], tripLimitReached: true },
});
const nothing = (): JourneyResponse => ({ ...clone(real), options: [], boarding: { used: [], candidates: clone(real).boarding.candidates } });

type Reply = unknown | (() => Response | Promise<Response>);
/** Responde pela URL exata; uma chave terminada em "*" vale para tudo o que começa com ela. */
function stubApi(routes: Record<string, Reply>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const reply = routes[url] ?? Object.entries(routes).find(([k]) => k.endsWith("*") && url.startsWith(k.slice(0, -1)))?.[1];
      if (reply === undefined) return new Response(JSON.stringify({ error: "rota desconhecida no teste: " + url }), { status: 404 });
      return typeof reply === "function" ? (reply as () => Response)() : new Response(JSON.stringify(reply), { status: 200 });
    }),
  );
  return calls;
}
function stubLocation(result: { lat: number; lng: number } | "denied") {
  const getCurrentPosition = vi.fn((ok: (p: unknown) => void, err: (e: unknown) => void) => {
    if (result === "denied") err({ code: 1, PERMISSION_DENIED: 1 });
    else ok({ coords: { latitude: result.lat, longitude: result.lng } });
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition, watchPosition: vi.fn(() => 1), clearWatch: vi.fn() },
  });
  return getCurrentPosition;
}
const flush = async (ms = 0) => {
  for (const step of [ms, 0, 0, 0]) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step);
    });
  }
};
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const field = (label: "De onde" | "Para onde") => screen.getByLabelText(label) as HTMLInputElement;
/** A caixa que está aberta (com as sugestões embaixo), pelo rótulo dela. */
const openField = () => document.querySelector(".pf.open .pf-l")?.textContent ?? null;
const type = async (label: "De onde" | "Para onde", text: string, wait = 400) => {
  fireEvent.input(field(label), { target: { value: text } });
  await flush(wait);
};
const addresses = () => Array.from(screen.getByRole("group", { name: "Endereços encontrados" }).querySelectorAll("button"));
/** O voltar do aparelho, como o navegador o faz (o mapa aberto ocupa uma entrada do histórico). */
const stubBack = () =>
  vi.spyOn(window.history, "back").mockImplementation(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
const rows = () =>
  Array.from(document.querySelectorAll(".busr")).map((el) => `${el.querySelector(".num")!.textContent} ${el.querySelector(".bdg")!.textContent}`);
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const embHead = (e: Element) => ["small", "b", "span"].map((t) => e.querySelector(":scope > " + t)!.textContent);
const open = async (url: string) => {
  navigate(url, { replace: true });
  const r = render(<App />);
  await flush();
  return r;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearPlacesCache();
  maps.length = 0;
  locationStore.set({ status: "idle", position: null });
  Reflect.deleteProperty(navigator, "geolocation");
  syncPathFromLocation();
});

describe("o resultado", () => {
  it("a URL reconstrói a tela: pede pela coordenada, sem pontos escolhidos, com pontos a até 250 m", async () => {
    const calls = stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    expect(calls).toEqual([JOURNEYS]);
    // as duas caixas de endereço mostram os lugares da URL, fechadas
    const od = screen.getByRole("group", { name: "De onde para onde" });
    expect(Array.from(od.querySelectorAll("input")).map((i) => i.value)).toEqual(["Rio Branco", "Rodoviária"]);
    expect(openField()).toBeNull();
    expect(readJourneys()).toEqual([]); // nada é guardado
    expect(localStorage.getItem("busu:ultimo:" + exploreJourney(readExplore(window.location.search))!.id)).toBeNull();
  });

  it("primeiro, onde embarcar: o cartão é enxuto, com os números recolhidos atrás de 'ver quais'", async () => {
    stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    const emb = document.querySelectorAll(".emb");
    expect(emb).toHaveLength(1);
    expect(embHead(emb[0]!)).toEqual(["embarque no ponto", "Av. Barão do Rio Branco 2017", "a 250 m · 7 linhas vão para lá deste ponto"]);
    const details = emb[0]!.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe("ver quais");
    expect(details.querySelector("p")!.textContent).toBe("620, 622, 626, 640, 646, 647, 766");
    expect(emb[0]!.querySelector(".emb-no")!.textContent).toBe(
      "O ponto mais perto do lugar apontado fica ali mesmo, mas por ele passam 76 linhas e nenhuma vai para lá.",
    );
    // com um ponto só, nenhuma linha leva letra de embarque
    expect(document.querySelector(".btag")).toBeNull();
    // a faixa de embarque vem antes da contagem e da lista
    expect(Array.from(document.querySelectorAll(".emb, .ex-count, .trl")).map((e) => e.className)).toEqual(["emb", "ex-count", "trl"]);
  });

  it("quando o 'de' é onde a pessoa está, a frase fala com ela", async () => {
    stubApi({ [JOURNEYS]: real });
    await open(`/explorar?de=${DE}&deNome=Onde+estou&para=${PARA}&paraNome=Rodovi%C3%A1ria`);
    expect(document.querySelector(".emb-no")!.textContent).toBe(
      "O ponto mais perto de você fica aqui mesmo, mas por ele passam 76 linhas e nenhuma vai para lá.",
    );
  });

  it("a contagem e a lista: as 6 primeiras, por horário, e 'ver as outras N'", async () => {
    stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    expect(document.querySelector(".ex-count")!.textContent).toBe("7 linhas chegam lá · nenhuma na rua agora");
    expect(rows()).toEqual(["766 só tabela", "647 só tabela", "620 só tabela", "626 só tabela", "622 só tabela", "640 só tabela"]);
    const first = document.querySelector(".busr")!;
    expect(first.querySelector(".dado")!.textContent).toBe("ZONA NORTE / CENTRO");
    expect(first.querySelector(".desce")!.textContent).toBe("desce em BR-267 11129, a 97 m");
    expect(first.querySelector(".tagn")).toBeNull(); // "+ nova" não existe no Explorar
    expect(screen.queryByLabelText("Filtrar pelo número da linha")).toBeNull(); // só com mais de 10 linhas

    fireEvent.click(button("ver as outras 1"));
    expect(rows()).toHaveLength(7);
    expect(rows()[6]).toBe("646 só tabela");
    expect(screen.queryByRole("button", { name: /ver as outras/ })).toBeNull();
  });

  it("ônibus de verdade vem antes de tabela, mesmo passando depois", async () => {
    stubApi({ [JOURNEYS]: withRealBus() });
    await open(URL_OK);
    expect(document.querySelector(".ex-count")!.textContent).toBe("7 linhas chegam lá · 1 na rua agora");
    expect(rows().slice(0, 3)).toEqual(["640 de verdade", "766 só tabela", "647 só tabela"]);
    expect(document.querySelector(".busr")!.textContent).toContain("a 3 pontos · visto há 20 s");
    expect(document.querySelector(".busr .desce")!.textContent).toBe("desce em Av. Brasil 410, no destino");
  });

  it("os dois destaques valem aqui: no ponto de embarque, os pontos são o que se lê primeiro", async () => {
    stubApi({ [JOURNEYS]: withRealBus() });
    await open(URL_OK);
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("Longe · a horanão sei onde você está");
    expect(document.querySelector(".busr .pri")!.textContent).toMatch(/^previsão/);
    const stop = real.boarding.used[0]!;
    act(() => locationStore.set({ status: "on", position: { lat: stop.lat + 0.0002, lng: stop.lng } }));
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("No ponto · os pontosvocê está a 20 m do ponto");
    expect(document.querySelector(".busr .pri")!.textContent).toBe("a 3 pontos");
  });

  it("tocar numa linha abre a mesma gaveta, na URL, sem 'é uma das minhas linhas'", async () => {
    stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    fireEvent.click(document.querySelector(".busb")!);
    expect(param("linha")).toBe("766");
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("h2")!.textContent).toBe("766 ZONA NORTE / CENTRO");
    expect(dialog.textContent).toContain("Rio Branco → Rodoviária");
    expect(dialog.textContent).toContain("embarca em Av. Barão do Rio Branco 2017");
    expect(dialog.textContent).not.toMatch(/minha/);
    fireEvent.keyDown(document, { key: "Escape" });
  });

  it("Atualizar carrega a hora do dado; sozinho, a cada 30 s", async () => {
    const calls = stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    expect(button(/Atualizar/).textContent).toBe("↻ Atualizardado das 00:40:04");
    await flush(29 * SEC);
    expect(calls).toHaveLength(1);
    await flush(2 * SEC);
    expect(calls).toHaveLength(2);
  });

  it("a tela que nasce oculta busca uma vez mesmo assim, e só volta a buscar quando fica visível", async () => {
    const calls = stubApi({ [JOURNEYS]: real });
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await open(URL_OK);
    expect(calls).toHaveLength(1);
    expect(rows()).toHaveLength(6);
    await flush(120 * SEC);
    expect(calls).toHaveLength(1);
    state.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(calls).toHaveLength(2);
  });
});

describe("num lugar movimentado: três pontos de embarque e 81 linhas", () => {
  const WIDE_URL = `${URL_OK}&raioDe=400`;
  beforeEach(() => vi.setSystemTime(Date.parse(wide.generatedAt)));

  it("cada ponto de embarque ganha uma letra, do mais perto ao mais longe, com a contagem e não a lista", async () => {
    const calls = stubApi({ [journeysUrl(400)]: wide });
    await open(WIDE_URL);
    expect(calls).toEqual([journeysUrl(400)]);
    const emb = Array.from(document.querySelectorAll(".emb"));
    expect(emb.map(embHead)).toEqual([
      ["embarque A", "Av. Barão do Rio Branco 2017", "a 250 m · 13 linhas vão para lá deste ponto"],
      ["embarque B", "Avenida Getúlio Vargas 642", "a 380 m · 55 linhas vão para lá deste ponto"],
      ["embarque C", "Avenida Getúlio Vargas 423", "a 390 m · 13 linhas vão para lá deste ponto"],
    ]);
    // nenhum número de linha solto no cartão: estão todos atrás do "ver quais", fechado
    expect(emb.every((e) => !e.querySelector("details")!.open)).toBe(true);
    expect(emb[1]!.querySelector("details p")!.textContent!.split(", ")).toHaveLength(55);
    // a frase do ponto mais perto que não serve aparece uma vez só
    expect(document.querySelectorAll(".emb-no")).toHaveLength(1);
    expect(document.querySelector(".emb-no")!.textContent).toContain("passam 76 linhas e nenhuma vai para lá");
  });

  it("a lista começa só com as linhas do ponto mais perto; as dos outros ficam atrás de um toque", async () => {
    stubApi({ [journeysUrl(400)]: wide });
    await open(WIDE_URL);
    expect(document.querySelector(".ex-count")!.textContent).toMatch(/^81 linhas chegam lá · /);
    const tags = () => Array.from(document.querySelectorAll(".busr")).map((r) => r.querySelector(".btag")!.textContent);
    expect(tags()).toEqual(Array(6).fill("embarque A"));
    expect(button("ver as outras 7")).toBeTruthy(); // o ponto A tem 13 linhas
    expect(button("mais 55 linhas no ponto B, a 380 m")).toBeTruthy();
    expect(button("mais 13 linhas no ponto C, a 390 m")).toBeTruthy();

    fireEvent.click(button("mais 55 linhas no ponto B, a 380 m"));
    expect(screen.queryByRole("button", { name: /no ponto B/ })).toBeNull();
    expect(button("ver as outras 62")).toBeTruthy(); // 13 do A e 55 do B, menos as 6 na tela
    fireEvent.click(button("ver as outras 62"));
    expect(document.querySelectorAll(".busr")).toHaveLength(68);
    expect(new Set(tags())).toEqual(new Set(["embarque A", "embarque B"]));
    // a ordem continua sendo por horário, com os dois pontos misturados
    const lines = Array.from(document.querySelectorAll(".busr .num")).map((n) => n.textContent);
    expect(lines.slice(0, 3)).toEqual(["766", "741", "717"]);
    expect(button("mais 13 linhas no ponto C, a 390 m")).toBeTruthy();
  });

  it("exceção: ônibus de verdade de outro ponto, chegando antes de todos os do ponto mais perto, sobe para a lista", async () => {
    const r = clone(wide);
    const o = r.options.find((x) => x.routeNumber === "741")!; // embarca no ponto B
    const at = Date.parse(r.generatedAt) + 4 * 60 * SEC;
    const dep: RealDepartureDto = {
      ...o.next!,
      at: new Date(at).toISOString(),
      clock: "01:00:58",
      kind: "real",
      vehicleId: "301",
      stopsAway: 2,
      atOrPastBoarding: false,
      gpsAt: new Date(Date.parse(r.generatedAt) - 15 * SEC).toISOString(),
      gpsAgeSeconds: 15,
    };
    o.next = dep;
    o.today.unshift(dep);
    o.hasRealVehicle = true;
    stubApi({ [journeysUrl(400)]: r });
    await open(WIDE_URL);
    const first = document.querySelector(".busr")!;
    expect(first.querySelector(".num")!.textContent).toBe("741");
    expect(first.querySelector(".bdg")!.textContent).toBe("de verdade");
    expect(first.querySelector(".btag")!.textContent).toBe("embarque B");
    expect(Array.from(document.querySelectorAll(".busr .btag")).slice(1).map((t) => t.textContent)).toEqual(Array(5).fill("embarque A"));
    expect(button("mais 54 linhas no ponto B, a 380 m")).toBeTruthy(); // a que subiu não é contada de novo
  });

  it("com mais de 10 linhas há um filtro pelo número, que procura em todas", async () => {
    stubApi({ [journeysUrl(400)]: wide });
    await open(WIDE_URL);
    const filter = screen.getByLabelText("Filtrar pelo número da linha");
    fireEvent.input(filter, { target: { value: "640" } });
    expect(rows().map((r) => r.split(" ")[0])).toEqual(["640"]);
    expect(document.querySelector(".busr .btag")!.textContent).toBe("embarque A");
    // procura também nas linhas dos pontos que ainda estão fechados
    fireEvent.input(filter, { target: { value: "741" } });
    expect(rows().map((r) => r.split(" ")[0])).toEqual(["741"]);
    expect(document.querySelector(".busr .btag")!.textContent).toBe("embarque B");
    expect(screen.queryByRole("button", { name: /no ponto/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /ver as outras/ })).toBeNull();
    fireEvent.input(filter, { target: { value: "99999" } });
    expect(screen.getByText("Nenhuma linha com esse número chega lá.")).toBeTruthy();
    fireEvent.input(filter, { target: { value: "" } });
    expect(document.querySelectorAll(".busr")).toHaveLength(6);
  });
});

describe("a espera e o resultado incompleto", () => {
  it("enquanto busca, diz o que está fazendo", async () => {
    let release: (r: Response) => void = () => {};
    stubApi({ [JOURNEYS]: () => new Promise<Response>((resolve) => (release = resolve)) });
    await open(URL_OK);
    expect(screen.getByText("Procurando entre as linhas que passam aqui…")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Carregando" })).toBeTruthy();
    release(new Response(JSON.stringify(real)));
    await flush();
    expect(screen.queryByText("Procurando entre as linhas que passam aqui…")).toBeNull();
    expect(rows()).toHaveLength(6);
  });

  it("incompleto: mostra o que já achou, repete sozinho a cada 3 s e para em 5; depois, só a pedido", async () => {
    const calls = stubApi({ [JOURNEYS]: () => new Response(JSON.stringify(incomplete())) });
    await open(URL_OK);
    expect(calls).toHaveLength(1);
    expect(screen.getByText("Ainda estou conhecendo as linhas deste lugar.")).toBeTruthy();
    expect(screen.getByText(/Estou buscando o resto/)).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();

    await flush(2 * SEC);
    expect(calls).toHaveLength(1); // nunca antes de 3 s
    await flush(1.2 * SEC);
    expect(calls).toHaveLength(2);
    for (let i = 0; i < 4; i++) await flush(3.2 * SEC);
    expect(calls).toHaveLength(6); // o primeiro pedido e 5 repetições
    await flush(120 * SEC);
    expect(calls).toHaveLength(6); // parou
    expect(screen.getByText(/Parei de tentar sozinho/)).toBeTruthy();

    fireEvent.click(button("Tentar de novo"));
    await flush();
    expect(calls).toHaveLength(7);
  });

  it("incompleto que se completa na repetição: o aviso some e as repetições param", async () => {
    let n = 0;
    const calls = stubApi({ [JOURNEYS]: () => new Response(JSON.stringify(++n < 3 ? incomplete() : real)) });
    await open(URL_OK);
    await flush(3.2 * SEC);
    await flush(3.2 * SEC);
    expect(calls).toHaveLength(3);
    expect(screen.queryByText("Ainda estou conhecendo as linhas deste lugar.")).toBeNull();
    expect(rows()).toHaveLength(6);
    await flush(10 * SEC);
    expect(calls).toHaveLength(3);
  });
});

describe("nenhuma linha direta", () => {
  it("diz com todas as letras e oferece pontos mais longe, destino mais largo, ou trocar o lugar", async () => {
    const calls = stubApi({ [JOURNEYS]: nothing(), [journeysUrl(500)]: nothing(), [journeysUrl(1000)]: nothing(), [journeysUrl(1000, 600)]: nothing() });
    await open(URL_OK);
    expect(screen.getByText("Nenhuma linha vai direto")).toBeTruthy();
    const text = () => document.querySelector(".empty")!.textContent;
    expect(text()).toContain("Olhei os pontos a até 250 m da origem");
    expect(text()).toContain("chega a até 400 m de Rodoviária");
    expect(text()).toContain("Este app não monta viagem com troca de ônibus.");
    expect(document.querySelector(".emb")).toBeNull();

    fireEvent.click(button("Procurar pontos mais longe (até 500 m)"));
    await flush();
    expect(param("raioDe")).toBe("500");
    expect(calls).toEqual([JOURNEYS, journeysUrl(500)]);
    expect(text()).toContain("Olhei os pontos a até 500 m da origem");
    fireEvent.click(button("Procurar pontos mais longe (até 1000 m)"));
    await flush();
    expect(param("raioDe")).toBe("1000");
    expect(text()).toContain("Olhei os pontos a até 1,0 km da origem");
    // no último degrau o botão some
    expect(screen.queryByRole("button", { name: /Procurar pontos mais longe/ })).toBeNull();

    fireEvent.click(button("Procurar até 600 m do destino"));
    await flush();
    expect(param("raio")).toBe("600");
    expect(calls[3]).toBe(journeysUrl(1000, 600));
    expect(text()).toContain("chega a até 600 m de Rodoviária");
    expect(screen.queryByRole("button", { name: /Procurar até/ })).toBeNull();

    fireEvent.click(button("Trocar o destino"));
    expect(openField()).toBe("Para onde");
  });
});

describe("de onde para onde: as caixas de endereço", () => {
  it("começo vazio: a caixa 'de' aberta, com 'onde estou' e a dica do que digitar, e nenhum pedido", async () => {
    const calls = stubApi({});
    await open("/explorar");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Explorar");
    // são dois campos de texto de verdade, cada um com o seu rótulo
    expect(field("De onde").tagName).toBe("INPUT");
    expect(field("Para onde").tagName).toBe("INPUT");
    expect(openField()).toBe("De onde");
    expect(button("◎ Onde estou")).toBeTruthy();
    expect(screen.getByText(/Digite a rua \(com o número, se souber\) ou o nome de um lugar/)).toBeTruthy();
    expect(button("De onde: apontar no mapa")).toBeTruthy();
    expect(button("Para onde: apontar no mapa")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Lugares usados há pouco" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Lugares guardados" })).toBeNull();
    // ninguém pediu o teclado ainda: o cursor só entra na caixa com o toque
    expect(document.activeElement).not.toBe(field("De onde"));
    expect(calls).toEqual([]);
  });

  it("por endereço nos dois campos: Rua do Exemplo do Bairro Exemplo → Rua Halfeld, e só então o resultado", async () => {
    vi.setSystemTime(Date.parse(journeysExemplo.generatedAt));
    const calls = stubApi({
      [geocodeUrl("Rua do Exemplo")]: geoRuaExemplo,
      [geocodeUrl("Rua Halfeld")]: geoHalfeld,
      [JOURNEYS_EH]: journeysExemplo,
    });
    await open("/explorar");
    await type("De onde", "Ru", 0);
    expect(screen.getByText("Digite pelo menos 3 letras.")).toBeTruthy();
    await type("De onde", "Rua do Exemplo", 200);
    expect(calls).toEqual([]); // ainda digitando
    expect(screen.getByRole("status", { name: "Carregando" })).toBeTruthy();
    await flush(200);
    expect(calls).toEqual([geocodeUrl("Rua do Exemplo")]);
    // duas ruas com o mesmo nome: o bairro, na linha de baixo, é o que as separa
    expect(addresses().map((b) => [b.querySelector("b")!.textContent, b.querySelector(".pick-a")!.textContent])).toEqual([
      ["Rua do Exemplo", "rua · Outro Bairro"],
      ["Rua do Exemplo", "rua · Bairro Exemplo"],
      ["Estrada União e Indústria - LMG-874", "estrada · Graminha"],
    ]);
    expect(screen.getByText("colaboradores do OpenStreetMap")).toBeTruthy();
    expect(document.querySelector(".trl")).toBeNull(); // primeiro os dois lugares; os ônibus, depois

    fireEvent.click(addresses()[1]!);
    await flush();
    // a rua vale direto como origem, pela coordenada do meio dela (não há mais pergunta de "altura")
    expect(param("de")).toBe(RUA_EXEMPLO);
    expect(param("deNome")).toBe("Rua do Exemplo");
    expect(field("De onde").value).toBe("Rua do Exemplo");
    // e a tela oferece ajustar no mapa: o botão do mapa, dentro da caixa, vira o convite
    expect(screen.getByText("É o meio da rua. Toque em “ajustar” para acertar a altura no mapa.")).toBeTruthy();
    expect(button("De onde: ajustar no mapa").textContent).toBe("⌖ajustar");
    expect(button("De onde: ajustar no mapa").className).toBe("pf-in hot");
    expect(button("Para onde: apontar no mapa").textContent).toBe("⌖mapa");

    // falta o "para": a caixa dele abre sozinha, com o cursor nela e o atalho do lugar que acabei de usar
    expect(openField()).toBe("Para onde");
    expect(document.activeElement).toBe(field("Para onde"));
    expect(screen.getByRole("group", { name: "Lugares usados há pouco" }).textContent).toBe("Rua do Exemplo");
    await type("Para onde", "Rua Halfeld");
    expect(addresses()[0]!.textContent).toBe("Rua Halfeldrua · Centro e Jardim Paineiras");
    expect(addresses()).toHaveLength(8);
    fireEvent.click(addresses()[0]!);
    await flush();
    expect(param("para")).toBe(HALFELD);
    expect(param("paraNome")).toBe("Rua Halfeld");
    expect(calls).toEqual([geocodeUrl("Rua do Exemplo"), geocodeUrl("Rua Halfeld"), JOURNEYS_EH]);
    // os nomes do cadastro dos ônibus saíram das sugestões: a busca antiga não é chamada
    expect(calls.some((c) => c.startsWith("/api/places/search"))).toBe(false);

    expect(openField()).toBeNull();
    expect(embHead(document.querySelector(".emb")!)).toEqual([
      "embarque no ponto",
      "Rua das Amostras 46",
      "a 200 m · 2 linhas vão para lá deste ponto",
    ]);
    expect(document.querySelector(".ex-count")!.textContent).toBe("2 linhas chegam lá · nenhuma na rua agora");
    expect(rows()).toEqual(["103 só tabela", "151 só tabela"]);
    expect(readRecent().map((p) => p.name)).toEqual(["Rua Halfeld", "Rua do Exemplo"]);
  });

  it("lugar com nome (a rodoviária) vale pela coordenada dele, sem a oferta de ajustar a rua", async () => {
    stubApi({ [geocodeUrl("rodoviária")]: geoRodoviaria });
    await open(`/explorar?de=${RUA_EXEMPLO}&deNome=Rua+do+Exemplo`);
    expect(openField()).toBe("Para onde");
    await type("Para onde", "rodoviária");
    expect(addresses()[0]!.textContent).toBe("Rodoviária de Juiz de Fora - Miguel Mansurterminal de ônibus · São Dimas");
    fireEvent.click(addresses()[0]!);
    await flush();
    expect(param("para")).toBe("-21.738816,-43.374927");
    expect(param("paraNome")).toBe("Rodoviária de Juiz de Fora - Miguel Mansur");
    expect(screen.queryByText(/É o meio da rua/)).toBeNull();
    expect(button("Para onde: ajustar no mapa").textContent).toBe("⌖mapa");
  });

  it("sugestões já vistas ficam guardadas enquanto o app está aberto: digitar o mesmo de novo não chama", async () => {
    const calls = stubApi({ [geocodeUrl("Rua do Exemplo")]: geoRuaExemplo });
    await open("/explorar");
    await type("De onde", "Rua do Exemplo");
    expect(addresses()).toHaveLength(3);
    // "limpar" esvazia a caixa e volta à dica
    fireEvent.click(button("De onde: limpar o texto"));
    await flush(400);
    expect(field("De onde").value).toBe("");
    expect(screen.queryByRole("group", { name: "Endereços encontrados" })).toBeNull();
    await type("De onde", "Rua do Exemplo");
    expect(addresses()).toHaveLength(3);
    expect(calls.filter((c) => c === geocodeUrl("Rua do Exemplo"))).toHaveLength(1);
  });

  it("endereço que o mapa não conhece: 'não achei', com o caminho de apontar no mapa", async () => {
    stubApi({ [geocodeUrl("Rua Que Não Existe")]: { query: "Rua Que Não Existe", results: [] } });
    await open("/explorar");
    await type("De onde", "Rua Que Não Existe");
    expect(screen.getByText("Não achei esse endereço")).toBeTruthy();
    expect(screen.getByText("Tente só o nome da rua, sem o número. Ou aponte no mapa.")).toBeTruthy();
    stubBack();
    fireEvent.click(button("⌖ Apontar no mapa"));
    await flush();
    expect(screen.getByRole("dialog").querySelector("h2")!.textContent).toBe("De onde: aponte no mapa");
  });

  it("o serviço de endereços falhou: diz quem falhou, deixa tentar de novo e aponta o mapa", async () => {
    let up = false;
    const calls = stubApi({
      [geocodeUrl("Rua Halfeld")]: () =>
        up ? new Response(JSON.stringify(geoHalfeld)) : new Response(JSON.stringify({ error: "O serviço de endereços não respondeu." }), { status: 502 }),
    });
    await open("/explorar");
    await type("De onde", "Rua Halfeld");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Não consegui buscar endereços.");
    expect(alert.textContent).toContain("O serviço de endereços não respondeu.");
    expect(button("⌖ Apontar no mapa")).toBeTruthy();
    up = true;
    fireEvent.click(button("Tentar de novo"));
    await flush();
    expect(calls).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(addresses()).toHaveLength(8);
  });

  it("servidor do app fora do ar na busca de endereço: a frase fala da rede e do servidor", async () => {
    stubApi({
      [geocodeUrl("Rua Halfeld")]: () => {
        throw new TypeError("fetch failed");
      },
    });
    await open("/explorar");
    await type("De onde", "Rua Halfeld");
    expect(screen.getByRole("alert").textContent).toContain("Não consegui falar com o servidor do app.");
  });

  it("'onde estou' só pede a localização depois do toque, e vira o 'de'", async () => {
    stubApi({});
    const locate = stubLocation({ lat: -21.76205254, lng: -43.34960556 });
    await open("/explorar");
    expect(locate).not.toHaveBeenCalled();
    fireEvent.click(button("◎ Onde estou"));
    await flush();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(param("de")).toBe("-21.762053,-43.349606");
    expect(param("deNome")).toBe("Onde estou");
    expect(field("De onde").value).toBe("Onde estou");
    expect(readRecent()).toEqual([]); // "onde estou" não vira atalho
    // o atalho é só da origem
    expect(openField()).toBe("Para onde");
    expect(screen.queryByRole("button", { name: "◎ Onde estou" })).toBeNull();
  });

  it("localização negada: explica e deixa o endereço e o mapa", async () => {
    stubApi({});
    stubLocation("denied");
    await open("/explorar");
    fireEvent.click(button("◎ Onde estou"));
    await flush();
    expect(screen.getByText("A localização está bloqueada para este app.")).toBeTruthy();
    expect(screen.getByText("Sem problema: digite o endereço ou aponte no mapa.")).toBeTruthy();
    expect(openField()).toBe("De onde");
    expect(param("de")).toBeNull();
  });

  it("um atalho usado há pouco preenche o campo com um toque", async () => {
    rememberPlace({ name: "Centro", lat: -21.76, lng: -43.35 });
    stubApi({});
    await open("/explorar");
    fireEvent.click(button("Centro"));
    await flush();
    expect(param("de")).toBe("-21.76,-43.35");
    expect(param("deNome")).toBe("Centro");
  });

  it("trocar um dos lugares: tocar na caixa abre as sugestões dela e esconde o resultado; cancelar devolve", async () => {
    stubApi({ [JOURNEYS]: real });
    await open(URL_OK);
    expect(document.querySelector(".trl")).not.toBeNull();
    act(() => field("Para onde").focus());
    expect(openField()).toBe("Para onde");
    expect(document.querySelector(".trl")).toBeNull();
    // o nome atual continua na caixa (selecionado, para digitar por cima) e não vira busca sozinho
    expect(field("Para onde").value).toBe("Rodoviária");
    await flush(400);
    expect(screen.queryByRole("group", { name: "Endereços encontrados" })).toBeNull();
    fireEvent.click(button("Cancelar: manter Rodoviária"));
    expect(openField()).toBeNull();
    expect(document.querySelector(".trl")).not.toBeNull();
    // Esc faz o mesmo
    act(() => field("De onde").focus());
    expect(openField()).toBe("De onde");
    fireEvent.keyDown(field("De onde"), { key: "Escape" });
    expect(openField()).toBeNull();
  });

  it("sem rede: a caixa não busca endereço, e diz por quê", async () => {
    const calls = stubApi({});
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await open("/explorar");
    await type("De onde", "Rua Halfeld");
    expect(screen.getByText("Sem rede: não dá para buscar endereços agora.")).toBeTruthy();
    expect(calls).toEqual([]);
  });
});

describe("apontar no mapa", () => {
  it("numa rua já escolhida: abre no meio dela, com o pino e os pontos de ônibus em volta; mover o pino muda a origem", async () => {
    vi.setSystemTime(Date.parse(journeysExemplo.generatedAt));
    const moved = "/api/journeys?from=-21.640123,-43.269123&to=" + HALFELD + "&fromRadius=250&toRadius=400";
    const calls = stubApi({ [JOURNEYS_EH]: journeysExemplo, [moved]: journeysExemplo, "/api/stops/near*": nearJson });
    const back = stubBack();
    const before = window.history.length;
    await open(URL_EH);
    expect(maps).toHaveLength(0); // o mapa (e o Leaflet) só são carregados quando alguém abre

    fireEvent.click(button("De onde: ajustar no mapa"));
    await flush();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.querySelector("h2")!.textContent).toBe("De onde: aponte no mapa");
    expect(window.history.length).toBe(before + 1); // o voltar do aparelho fecha o mapa
    expect(maps).toHaveLength(1);
    expect(maps[0]!.options).toMatchObject({
      center: { lat: -21.639758, lng: -43.26857 },
      zoom: 17,
      pin: { lat: -21.639758, lng: -43.26857 },
      radiusM: 250, // o círculo é o raio em que a origem procura pontos
    });
    // os pontos de ônibus em volta do pino, pela rota que já existe
    await flush(500);
    expect(calls).toContain(stopsNearUrl({ lat: -21.639758, lng: -43.26857 }, 250));
    expect(maps[0]!.stops).toHaveLength(3);
    expect(dialog.querySelector(".mapp-hint")!.textContent).toBe("3 pontos de ônibus a até 250 m do pino (as bolinhas). Arraste o pino para ajustar.");

    // a pessoa arrasta o pino
    act(() => maps[0]!.options.onPin({ lat: -21.6401234567, lng: -43.2691234567 }));
    await flush(500);
    expect(calls).toContain(stopsNearUrl({ lat: -21.640123, lng: -43.269123 }, 250));
    expect(param("de")).toBe(RUA_EXEMPLO); // nada muda antes de confirmar
    fireEvent.click(button("Usar este lugar"));
    await flush();
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(maps[0]!.destroyed).toBe(true);
    // a coordenada é a do pino (6 casas); o nome continua o da rua
    expect(param("de")).toBe("-21.640123,-43.269123");
    expect(param("deNome")).toBe("Rua do Exemplo");
    expect(param("para")).toBe(HALFELD);
    expect(calls[calls.length - 1]).toBe(moved);
  });

  it("sem lugar escolhido: abre no centro da cidade, sem pino; só dá para usar depois de tocar no mapa", async () => {
    stubApi({ "/api/stops/near*": { at: { lat: 0, lng: 0 }, radiusM: 400, stops: [] } });
    stubBack();
    await open(`/explorar?de=${RUA_EXEMPLO}&deNome=Rua+do+Exemplo`);
    fireEvent.click(button("Para onde: apontar no mapa"));
    await flush();
    expect(maps[0]!.options).toMatchObject({ center: { lat: -21.7609, lng: -43.3496 }, zoom: 13, pin: null, radiusM: 400 });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector(".mapp-hint")!.textContent).toBe("Toque no mapa onde fica o lugar. Depois dá para arrastar o pino.");
    expect(button("Usar este lugar").disabled).toBe(true);

    act(() => maps[0]!.options.onPin({ lat: -21.7505, lng: -43.3601 }));
    await flush(500);
    expect(dialog.querySelector(".mapp-hint")!.textContent).toBe(
      "Nenhum ponto de ônibus a até 400 m do pino. Tente mais perto de uma rua onde passa ônibus.",
    );
    fireEvent.click(button("Usar este lugar"));
    await flush();
    expect(param("para")).toBe("-21.7505,-43.3601");
    expect(param("paraNome")).toBe("Lugar no mapa");
    expect(field("Para onde").value).toBe("Lugar no mapa");
    // um pino sem nome não vira atalho de "usados há pouco"
    expect(readRecent()).toEqual([]);
  });

  it("Fechar, Esc e o voltar do aparelho saem do mapa sem mudar nada", async () => {
    stubApi({ [JOURNEYS_EH]: journeysExemplo, "/api/stops/near*": nearJson });
    stubBack();
    await open(URL_EH);
    for (const leave of [
      () => fireEvent.click(button("Fechar")),
      () => fireEvent.keyDown(document, { key: "Escape" }),
      () => window.dispatchEvent(new PopStateEvent("popstate")),
    ]) {
      fireEvent.click(button("Para onde: ajustar no mapa"));
      await flush();
      act(() => maps[maps.length - 1]!.options.onPin({ lat: -21.7, lng: -43.3 }));
      expect(screen.getByRole("dialog")).toBeTruthy();
      act(() => {
        leave();
      });
      await flush();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(param("para")).toBe(HALFELD);
    }
    expect(maps).toHaveLength(3);
  });

  it("'onde estou' ajustado no mapa deixa de se chamar 'onde estou'", async () => {
    stubApi({ "/api/stops/near*": nearJson });
    stubBack();
    await open(`/explorar?de=${DE}&deNome=Onde+estou`);
    fireEvent.click(button("De onde: ajustar no mapa"));
    await flush();
    act(() => maps[0]!.options.onPin({ lat: -21.7625, lng: -43.3499 }));
    fireEvent.click(button("Usar este lugar"));
    await flush();
    expect(param("de")).toBe("-21.7625,-43.3499");
    expect(param("deNome")).toBe("Lugar no mapa");
  });
});

describe("lugares guardados com nome", () => {
  it("guardar como 'Casa': a caixa e a URL passam a dizer Casa, sem refazer a busca dos ônibus", async () => {
    vi.setSystemTime(Date.parse(journeysExemplo.generatedAt));
    const calls = stubApi({ [JOURNEYS_EH]: journeysExemplo });
    await open(URL_EH);
    expect(calls).toEqual([JOURNEYS_EH]);
    fireEvent.click(button("De onde: guardar este lugar com um nome"));
    const sheet = screen.getByRole("dialog");
    expect(sheet.querySelector("h2")!.textContent).toBe("Guardar este lugar");
    expect(sheet.querySelector("small")!.textContent).toBe("Rua do Exemplo");
    expect(button("Guardar").disabled).toBe(true); // sem nome não guarda
    fireEvent.click(button("Casa"));
    expect((screen.getByLabelText("O nome deste lugar") as HTMLInputElement).value).toBe("Casa");
    fireEvent.click(button("Guardar"));
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(JSON.parse(localStorage.getItem("busu:lugares")!)).toEqual([{ name: "Casa", lat: -21.639758, lng: -43.26857 }]);
    expect(param("deNome")).toBe("Casa");
    expect(param("de")).toBe(RUA_EXEMPLO);
    expect(field("De onde").value).toBe("Casa");
    // a coordenada é a mesma: nenhum pedido novo, e o resultado continua na tela
    expect(calls).toEqual([JOURNEYS_EH]);
    expect(rows()).toHaveLength(2);
    // a caixa agora mostra que o lugar está guardado
    expect(button("De onde: lugar guardado como Casa. Renomear ou remover")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "De onde: guardar este lugar com um nome" })).toBeNull();
  });

  it("os guardados aparecem primeiro: antes de digitar, e ao digitar o nome (sem ir ao serviço de endereços por isso)", async () => {
    savePlace("Casa", { lat: -21.639758, lng: -43.26857 });
    savePlace("Trabalho", { lat: -21.761348, lng: -43.349607 });
    rememberPlace({ name: "Rua Halfeld", lat: -21.761348, lng: -43.349607 }); // o mesmo lugar do Trabalho: não repete
    rememberPlace({ name: "Centro", lat: -21.76, lng: -43.35 });
    const calls = stubApi({ [geocodeUrl("casa")]: { query: "casa", results: [] }, [JOURNEYS_EH]: journeysExemplo });
    await open("/explorar");
    const savedGroup = () => Array.from(screen.getByRole("group", { name: "Lugares guardados" }).querySelectorAll(".pick")).map((b) => b.textContent);
    expect(savedGroup()).toEqual(["★ Casa", "★ Trabalho"]);
    expect(screen.getByRole("group", { name: "Lugares usados há pouco" }).textContent).toBe("Centro");
    // os guardados vêm antes dos usados há pouco
    const order = Array.from(document.querySelectorAll(".pf-panel h3")).map((h) => h.textContent);
    expect(order).toEqual(["Lugares guardados", "Usados há pouco"]);

    await type("De onde", "ca", 0);
    expect(savedGroup()).toEqual(["★ Casa"]); // já com duas letras, antes de qualquer busca
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("group", { name: "Lugares guardados" }).querySelector(".pick")!);
    await flush();
    expect(param("de")).toBe(RUA_EXEMPLO);
    expect(param("deNome")).toBe("Casa");
    expect(readRecent().map((p) => p.name)).toEqual(["Centro", "Rua Halfeld"]); // guardado não entra nos usados há pouco

    fireEvent.click(screen.getByRole("group", { name: "Lugares guardados" }).querySelectorAll(".pick")[1]!);
    await flush();
    expect(param("para")).toBe(HALFELD);
    expect(param("paraNome")).toBe("Trabalho");
    expect(calls).toEqual([JOURNEYS_EH]);
  });

  it("renomear e remover um lugar guardado, pela lista e pela caixa", async () => {
    savePlace("Casa", { lat: -21.639758, lng: -43.26857 });
    savePlace("Trabalho", { lat: -21.761348, lng: -43.349607 });
    stubApi({ [JOURNEYS_EH]: journeysExemplo });
    await open(`/explorar?de=${RUA_EXEMPLO}&deNome=Casa&para=${HALFELD}&paraNome=Trabalho`);

    // pela caixa: o lugar que está nela
    fireEvent.click(button("Para onde: lugar guardado como Trabalho. Renomear ou remover"));
    const input = screen.getByLabelText("O nome deste lugar") as HTMLInputElement;
    expect(input.value).toBe("Trabalho");
    expect(button("Guardar o nome").disabled).toBe(true);
    fireEvent.input(input, { target: { value: "casa" } });
    expect(screen.getByText("Já existe outro lugar guardado com esse nome.")).toBeTruthy();
    expect(button("Guardar o nome").disabled).toBe(true);
    fireEvent.input(input, { target: { value: "Escritório" } });
    fireEvent.click(button("Guardar o nome"));
    await flush();
    expect(readSavedPlaces().map((p) => p.name)).toEqual(["Casa", "Escritório"]);
    expect(param("paraNome")).toBe("Escritório"); // a caixa acompanha o nome novo

    // pela lista: remover pede confirmação
    act(() => field("De onde").focus());
    fireEvent.click(button("Renomear ou remover Casa"));
    fireEvent.click(button("Remover este lugar"));
    expect(screen.getByRole("alert").textContent).toContain('Remover "Casa"?');
    fireEvent.click(button("Não remover"));
    expect(readSavedPlaces()).toHaveLength(2);
    fireEvent.click(button("Remover este lugar"));
    fireEvent.click(button("Remover"));
    await flush();
    expect(readSavedPlaces().map((p) => p.name)).toEqual(["Escritório"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(Array.from(screen.getByRole("group", { name: "Lugares guardados" }).querySelectorAll(".pick")).map((b) => b.textContent)).toEqual(["★ Escritório"]);
  });

  it("as contas: o nome é a identidade; guardar de novo troca o lugar; armazenamento estragado vira lista vazia", () => {
    expect(SAVED_PLACES_KEY).toBe("busu:lugares");
    expect(savePlace("  Casa  ", { lat: 1, lng: 1 })).toEqual([{ name: "Casa", lat: 1, lng: 1 }]);
    savePlace("Trabalho", { lat: 2, lng: 2 });
    // mesmo nome (sem ligar para caixa e acento): troca o lugar, não duplica
    expect(savePlace("casa", { lat: 3, lng: 3 })).toEqual([
      { name: "casa", lat: 3, lng: 3 },
      { name: "Trabalho", lat: 2, lng: 2 },
    ]);
    expect(savePlace("   ", { lat: 9, lng: 9 })).toHaveLength(2); // sem nome não guarda
    // renomear para um nome que já é de outro não faz nada
    expect(renameSavedPlace("casa", "trabalho").map((p) => p.name)).toEqual(["casa", "Trabalho"]);
    expect(renameSavedPlace("casa", "Casa da mãe").map((p) => p.name)).toEqual(["Casa da mãe", "Trabalho"]);
    expect(savePlace("x".repeat(50), { lat: 4, lng: 4 })[2]!.name).toHaveLength(30);
    expect(removeSavedPlace("TRABALHO").map((p) => p.name)).toEqual(["Casa da mãe", "x".repeat(30)]);
    localStorage.setItem(SAVED_PLACES_KEY, "{estragado");
    expect(readSavedPlaces()).toEqual([]);
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify([{ name: "ok", lat: 1, lng: 2 }, { name: "", lat: 1, lng: 2 }, { name: "sem coordenada" }, "lixo"]));
    expect(readSavedPlaces()).toEqual([{ name: "ok", lat: 1, lng: 2 }]);
  });
});

describe("erro e sem rede", () => {
  it("erro: diz quem falhou e deixa tentar de novo", async () => {
    let up = false;
    const calls = stubApi({ [JOURNEYS]: () => (up ? new Response(JSON.stringify(real)) : new Response("{}", { status: 500 })) });
    await open(URL_OK);
    expect(screen.getByRole("alert").textContent).toContain("O servidor do app respondeu com erro.");
    up = true;
    await flush(21 * SEC);
    fireEvent.click(button("Tentar de novo"));
    await flush();
    expect(calls).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rows()).toHaveLength(6);
  });

  it("sem rede: a tela diz que explorar precisa de rede, e não chama", async () => {
    const calls = stubApi({ [JOURNEYS]: real });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await open(URL_OK);
    expect(screen.getByText("Explorar precisa de rede: os endereços, o mapa e os ônibus vêm da internet.")).toBeTruthy();
    expect(calls).toEqual([]);
    expect(button(/Atualizar/).disabled).toBe(true);
  });
});

describe("guardar este trajeto", () => {
  it("leva ao passo do nome de /novo com o rascunho pronto; quem grava é o Guardar de lá", async () => {
    const near = stopsNearUrl({ lat: -21.76205254, lng: -43.34960556 }, 300);
    stubApi({ [JOURNEYS]: real, [near]: nearJson, [destinationsUrl([28324825])]: destinationsJson });
    await open(URL_OK);
    fireEvent.click(button("☆ Guardar este trajeto"));
    await flush();
    expect(window.location.pathname).toBe("/novo");
    expect(readDraft(window.location.search)).toMatchObject({
      step: "nome",
      at: { lat: -21.76205254, lng: -43.34960556 },
      radiusM: 300,
      stopIds: [28324825],
      dest: "explorado",
      destAt: { lat: -21.73820496, lng: -43.37425613 },
      destName: "Rodoviária",
      only: ["766", "647", "620", "626", "622", "640", "646"],
      fromRadiusM: 250,
      name: "Rio Branco → Rodoviária",
    });
    expect(readJourneys()).toEqual([]);
    expect(document.querySelector(".steph small")!.textContent).toBe("Passo 4 de 5");
    expect((screen.getByLabelText("O nome é seu: pode ser qualquer um") as HTMLInputElement).value).toBe("Rio Branco → Rodoviária");

    fireEvent.click(button("Continuar"));
    await flush();
    fireEvent.click(button("Guardar"));
    await flush();
    expect(readJourneys()).toEqual([
      {
        id: "rio-branco-rodoviaria",
        nickname: "Rio Branco → Rodoviária",
        // a origem é o LUGAR do Explorar, com o raio de lá; os pontos de embarque não são fixados
        origin: { name: "Rio Branco", lat: -21.76205254, lng: -43.34960556, stopIds: [] },
        destination: { name: "Rodoviária", lat: -21.73820496, lng: -43.37425613 },
        destinationRadiusM: 400,
        myLines: ["620", "622", "626", "640", "646", "647", "766"],
        originRadiusM: 250,
      },
    ]);
    expect(window.location.search).toBe("?t=rio-branco-rodoviaria");
  });

  it("com a origem ampliada, o raio vai junto: o trajeto guardado abre em Meus trajetos pedindo o mesmo raio", async () => {
    // o embarque fica a 748 m: /novo precisa enxergar o ponto, então procura os pontos a 1000 m
    const far = clone(real);
    far.boarding.used[0]!.distanceFromOriginM = 748;
    far.boarding.candidates = far.boarding.candidates.filter((c) => c.usedForBoarding);
    const near = stopsNearUrl({ lat: -21.76205254, lng: -43.34960556 }, 1000);
    const calls = stubApi({ [journeysUrl(1000)]: far, [near]: nearJson, [destinationsUrl([28324825])]: destinationsJson });
    await open(URL_OK + "&raioDe=1000");
    expect(document.querySelector(".emb > span")!.textContent).toContain("a 750 m");
    fireEvent.click(button("☆ Guardar este trajeto"));
    await flush();
    expect(readDraft(window.location.search)).toMatchObject({ radiusM: 1000, fromRadiusM: 1000, stopIds: [28324825] });
    fireEvent.click(button("Continuar"));
    await flush();
    expect(document.querySelector(".nt-sum")!.textContent).toContain("procura pontos a até 1000 m da saída");
    fireEvent.click(button("Guardar"));
    await flush();
    expect(readJourneys()[0]).toMatchObject({ origin: { name: "Rio Branco", stopIds: [] }, originRadiusM: 1000 });
    // Meus trajetos pede com o mesmo raio, e diz qual é
    expect(calls.filter((u) => u.startsWith("/api/journeys")).at(-1)).toBe(journeysUrl(1000));
    expect(document.querySelector(".raio-t")!.textContent).toBe("Procurando pontos de embarque a até 1000 m da origem. É o mais longe que eu procuro.");
  });
});

describe("procurar pontos mais longe", () => {
  const radiusText = () => document.querySelector(".raio-t")!.textContent;

  it("abaixo da lista, sempre: diz o raio, amplia 250 → 500 → 1000 m pela URL, e volta a 250", async () => {
    const calls = stubApi({ [JOURNEYS]: real, [journeysUrl(500)]: real, [journeysUrl(1000)]: real });
    await open(URL_OK);
    expect(rows()).toHaveLength(6);
    expect(radiusText()).toBe("Procurando pontos de embarque a até 250 m da origem.");
    expect(screen.queryByRole("button", { name: /Voltar a 250 m/ })).toBeNull();
    // o controle vem depois da lista e antes de "Guardar este trajeto"
    const order = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(order(document.querySelector(".trl")!, document.querySelector(".raio")!)).toBe(true);
    expect(order(document.querySelector(".raio")!, button("☆ Guardar este trajeto"))).toBe(true);

    fireEvent.click(button("Procurar pontos mais longe (até 500 m)"));
    await flush();
    expect(param("raioDe")).toBe("500");
    expect(calls).toEqual([JOURNEYS, journeysUrl(500)]);
    expect(radiusText()).toBe("Procurando pontos de embarque a até 500 m da origem.");

    fireEvent.click(button("Procurar pontos mais longe (até 1000 m)"));
    await flush();
    expect(param("raioDe")).toBe("1000");
    expect(calls[2]).toBe(journeysUrl(1000));
    expect(radiusText()).toBe("Procurando pontos de embarque a até 1000 m da origem. É o mais longe que eu procuro.");
    expect(screen.queryByRole("button", { name: /Procurar pontos mais longe/ })).toBeNull();

    fireEvent.click(button("Voltar a 250 m"));
    await flush();
    expect(param("raioDe")).toBeNull();
    expect(radiusText()).toBe("Procurando pontos de embarque a até 250 m da origem.");
  });

  it("um link antigo com 400 m continua valendo, e o próximo degrau é 500 m", async () => {
    stubApi({ [journeysUrl(400)]: wide });
    await open(URL_OK + "&raioDe=400");
    expect(radiusText()).toBe("Procurando pontos de embarque a até 400 m da origem.");
    expect(button("Procurar pontos mais longe (até 500 m)")).toBeTruthy();
    expect(button("Voltar a 250 m")).toBeTruthy();
  });

  it("cada ponto de embarque continua dizendo a distância, no cartão e no botão das linhas dele", async () => {
    stubApi({ [journeysUrl(400)]: wide });
    await open(URL_OK + "&raioDe=400");
    const cards = Array.from(document.querySelectorAll(".emb > span")).map((e) => e.textContent ?? "");
    expect(cards.length).toBeGreaterThan(1);
    expect(cards.every((c) => /^(a \d+ m|é no lugar apontado) · /.test(c))).toBe(true);
    expect(screen.getAllByRole("button", { name: /no ponto [B-Z], a \d+ m$/ }).length).toBeGreaterThan(0);
  });

  it("o ponto mais perto que não serve: uma linha é 'passa 1 linha', no singular", async () => {
    const one = clone(real);
    one.boarding.candidates.find((c) => !c.usedForBoarding && c.linesServing === 0 && c.linesTotal > 0)!.linesTotal = 1;
    stubApi({ [JOURNEYS]: one });
    await open(URL_OK);
    expect(document.querySelector(".emb-no")!.textContent).toBe(
      "O ponto mais perto do lugar apontado fica ali mesmo, mas por ele passa 1 linha, e ela não vai para lá.",
    );
  });
});

describe("as contas do Explorar", () => {
  it("a busca vai e volta da URL", () => {
    const q = readExplore(`?de=${DE}&deNome=Rio+Branco&para=${PARA}&paraNome=Rodovi%C3%A1ria&raioDe=400&raio=600&linha=640`);
    expect(q).toEqual({
      from: { name: "Rio Branco", lat: -21.76205254, lng: -43.34960556 },
      to: { name: "Rodoviária", lat: -21.73820496, lng: -43.37425613 },
      fromRadiusM: 400,
      radiusM: 600,
      line: "640",
    });
    expect(readExplore(exploreQuery(q))).toEqual(q);
    expect(readExplore("?de=abc&para=1")).toEqual({ from: null, to: null, fromRadiusM: 250, radiusM: 400, line: null });
    expect(exploreQuery(readExplore(""))).toBe("");
  });

  it("os lugares usados há pouco: o último na frente, sem repetir, no máximo 6", () => {
    for (let i = 1; i <= 8; i++) rememberPlace({ name: "L" + i, lat: i, lng: i });
    expect(readRecent().map((p) => p.name)).toEqual(["L8", "L7", "L6", "L5", "L4", "L3"]);
    rememberPlace({ name: "L5", lat: 5, lng: 5 });
    expect(readRecent().map((p) => p.name)).toEqual(["L5", "L8", "L7", "L6", "L4", "L3"]);
    localStorage.setItem(RECENT_KEY, "{estragado");
    expect(readRecent()).toEqual([]);
  });

  it("o resultado: embarque, ponto mais perto que não serve, e o raio que cobre os pontos usados", () => {
    const j = exploreJourney(readExplore(URL_OK.slice("/explorar".length)))!;
    const r = buildExploreResult(real, buildJourneyView(real, j, NOW));
    expect(r.boardings).toEqual([
      { stopId: 28324825, letter: null, name: "Av. Barão do Rio Branco 2017", distanceM: 247, lines: ["766", "647", "620", "626", "622", "640", "646"] },
    ]);
    expect(r.nearerUseless).toEqual({ distanceM: 0, linesTotal: 76 });
    expect(r.liveCount).toBe(0);
    expect(r.letterOf).toEqual({});
    expect(r.lines.every((l) => !l.isNew)).toBe(true);
    expect(radiusCovering(r.boardings)).toBe(300);
    expect(radiusCovering([{ ...r.boardings[0]!, distanceM: 90 }])).toBe(150);
    // com a origem ampliada, o embarque pode passar dos 600 m de /novo
    expect(radiusCovering([{ ...r.boardings[0]!, distanceM: 748 }])).toBe(1000);
  });

  it("com um ponto de embarque só, não há o que separar", () => {
    const j = exploreJourney(readExplore(URL_OK.slice("/explorar".length)))!;
    const r = buildExploreResult(real, buildJourneyView(real, j, NOW));
    expect(splitByBoarding(r)).toEqual({ main: r.lines, others: [] });
  });

  // placeTitle, streetKey, stopsAlongStreet, headsTo e stopSense eram da entrada antiga (nomes do cadastro e
  // "altura" de uma rua). A tela não os usa mais; as contas continuam em explore.ts e continuam conferidas aqui.
  it("o título de um lugar: ponta de linha diz onde fica; rua e bairro ficam como vieram", () => {
    const results = (searchRodovi as { results: PlaceResultDto[] }).results;
    expect(placeTitle(results[5]!)).toEqual({ title: "Rodoviaria/Via Dr. Romuado", where: "em Mariano Procópio", sub: "ponta da linha 640" });
    expect(placeTitle(results[0]!)).toEqual({ title: "Rodovia Vital Brasil", where: null, sub: "rua · Floresta" });
  });

  it("a rua de um ponto, o número do endereço e a ordem ao longo da rua", () => {
    expect(streetKey("Av. Barão do Rio Branco 2017-2099 - Centro Juiz de Fora - MG Brasil")).toBe("avenida barao do rio branco");
    expect(streetKey("Avenida Barão do Rio Branco")).toBe("avenida barao do rio branco");
    expect(streetKey("R. Francisco Brandi 73-105 - São Mateus")).toBe("rua francisco brandi");
    expect(streetKey("Av. Presidente Itamar Franco 986 - Centro")).not.toBe(streetKey("Avenida Barão do Rio Branco"));
    expect(houseNumber("Av. Barão do Rio Branco 2017-2099 - Centro Juiz de Fora - MG Brasil")).toBe(2017);
    expect(houseNumber("Rua Sem Número - Centro")).toBeNull();
    const along = stopsAlongStreet(nearStreet.stops, "Avenida Barão do Rio Branco");
    expect(along.map((s) => houseNumber(s.name))).toEqual([2288, 2679, 2872, 3053]);
    // o sentido de cada lado, e se dá para dizer que dali há linha para o destino
    // o sentido sai dos próximos bairros (`towards`); o segundo só entra se a maioria das linhas também passa nele
    expect(along.map(stopSense)).toEqual(["Bom Pastor e Santa Luzia", "Mariano Procópio", "Bom Pastor e Santa Luzia", "Centro e Mariano Procópio"]);
    // sem `towards` (ponto no fim do caminho, ou resposta antiga do servidor): caem os fins de linha
    const bare = along.map((st) => ({ ...st, towards: [] }));
    expect(bare.map(stopSense)).toEqual([
      "Cruzeiro do Sul e Santa Luzia",
      "Centro e Bandeirantes",
      "Cruzeiro do Sul e Santa Luzia",
      "Centro e Bandeirantes",
    ]);
    expect(stopSense({ ...along[0]!, towards: undefined } as unknown as typeof along[0] & object)).toBe("Cruzeiro do Sul e Santa Luzia");
    // `towards` que fala de uma linha só, num ponto de 76, não vale como sentido
    expect(stopSense({ ...along[0]!, towards: [{ name: "Grama", lineCount: 1 }] })).toBe("Cruzeiro do Sul e Santa Luzia");
    expect(towardsSense({ ...along[0]!, towards: [{ name: "Grama", lineCount: 1 }] })).toBeNull();
    expect(along.map((st) => headsTo(st, "Bandeirantes"))).toEqual([false, true, false, true]);
    // o nome da linha não conta (a 640 passa dos dois lados): pelo nome "Rodoviária" não dá para saber
    expect(along.map((st) => headsTo(st, "Rodoviaria/Via Dr. Romuado"))).toEqual([false, false, false, false]);
    // repetidos (das buscas nas pontas) não duplicam
    expect(stopsAlongStreet([...nearStreet.stops, ...nearStreet.stops], "Avenida Barão do Rio Branco")).toHaveLength(4);
  });
});
