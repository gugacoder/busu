import { act, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geocodeUrl } from "../src/api/geocode.ts";
import { clearPlacesCache, destinationsUrl, stopsNearUrl } from "../src/api/places.ts";
import type { DestinationsResponse, StopsNearResponse } from "../src/api/places-types.ts";
import { App } from "../src/app.tsx";
import {
  buildJourney,
  draftQuery,
  fold,
  groupHeadings,
  linesOf,
  nameSuggestions,
  offsetM,
  readDraft,
} from "../src/journeys/draft.ts";
import { locationStore } from "../src/journeys/geo.ts";
import { sampleReal } from "../src/journeys/sample-data.ts";
import { readJourneys, saveJourneys } from "../src/journeys/saved.ts";
import type { JourneyResponse } from "../src/api/journeys-types.ts";
import { EMPTY_STATE } from "../src/journeys/controller.ts";
import { MyRoutesView } from "../src/pages/MyRoutes.tsx";
import { readRecent } from "../src/journeys/explore.ts";
import { draftPlace, effectiveStep } from "../src/pages/NewRoute.tsx";
import type { PinMapOptions } from "../src/places/leaflet-map.ts";
import { savePlace } from "../src/places/saved-places.ts";
import { navigate, syncPathFromLocation } from "../src/router/router.tsx";
// respostas REAIS do servidor (rotas que não tocam a base), gravadas em 29/11/2026
// a resposta de antes de o servidor mandar as ruas de cada bairro (para conferir que a tela a tolera)
import oldDestinationsJson from "./fixtures/places/destinations-28325262.json";
import destinationsJson from "./fixtures/places/destinations-path-28325262.json";
import journeysGetulioJson from "./fixtures/places/journeys-riani-getulio-vargas.json";
import destinationsTwoJson from "./fixtures/places/destinations-two-stops.json";
import nearJson from "./fixtures/places/stops-near-riani.json";
// respostas gravadas de /api/geocode e os pontos a até 300 m do meio da Rua do Exemplo, em 29/11/2026.
// "Rua do Exemplo" é um lugar fictício: o nome, as coordenadas e os pontos em volta foram trocados
import geoRuaExemplo from "./fixtures/geocode/rua-do-exemplo.json";
import nearExemploJson from "./fixtures/geocode/stops-near-rua-do-exemplo-300.json";

/** O Leaflet não entra nos testes: no lugar do mapa, um registro do que a tela pediu a ele. */
const maps = vi.hoisted(() => [] as { options: PinMapOptions }[]);
vi.mock("../src/places/leaflet-map.ts", () => ({
  createPinMap: (_el: HTMLElement, options: PinMapOptions) => {
    maps.push({ options });
    return { setStops: () => {}, destroy: () => {} };
  },
}));

const near = nearJson as unknown as StopsNearResponse;
const nearExemplo = nearExemploJson as unknown as StopsNearResponse;
const destinations = destinationsJson as unknown as DestinationsResponse;
const destinationsTwo = destinationsTwoJson as unknown as DestinationsResponse;
/** O meio da Rua do Exemplo (lugar fictício). */
const RUA_EXEMPLO = { lat: -21.639758, lng: -43.26857 };
const BOX = "Não estou lá: de onde você sai";

const RIANI = { lat: -21.66901207, lng: -43.30947113 };
const HERE = stopsNearUrl(RIANI, 150);
/** A posição do celular vai para a URL com 6 casas (uns 10 cm): é com ela que os pontos são pedidos. */
const HERE_ROUNDED = stopsNearUrl({ lat: -21.669012, lng: -43.309471 }, 150);

type Reply = unknown | (() => Response | Promise<Response>);

/** Um servidor de mentira: responde pela URL exata; o que não está na lista dá 404. */
function stubApi(routes: Record<string, Reply>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const reply = Object.entries(routes).find(([k]) => url === k || (k.endsWith("*") && url.startsWith(k.slice(0, -1))))?.[1];
      if (reply === undefined) return new Response(JSON.stringify({ error: "rota desconhecida no teste: " + url }), { status: 404 });
      return typeof reply === "function" ? (reply as () => Response)() : new Response(JSON.stringify(reply), { status: 200 });
    }),
  );
  return calls;
}

function stubLocation(result: { lat: number; lng: number } | "denied" | "unavailable") {
  const getCurrentPosition = vi.fn((ok: (p: unknown) => void, err: (e: unknown) => void) => {
    if (typeof result === "string") err({ code: result === "denied" ? 1 : 2, PERMISSION_DENIED: 1 });
    else ok({ coords: { latitude: result.lat, longitude: result.lng } });
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition, watchPosition: vi.fn(() => 1), clearWatch: vi.fn() },
  });
  return getCurrentPosition;
}

/**
 * Deixa o tempo andar e a tela assentar. Um toque aqui costuma encadear: muda a URL, a tela redesenha,
 * o efeito pede ao servidor, a resposta chega e a tela redesenha de novo. Por isso, mais de uma volta.
 */
const flush = async (ms = 0) => {
  for (const step of [ms, 0, 0]) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step);
    });
  }
};
const stepLabel = () => document.querySelector(".steph small")!.textContent;
const question = () => document.querySelector(".steph h2")!.textContent;
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const checks = () => screen.getAllByRole("checkbox").map((c) => [c.getAttribute("aria-checked"), c.textContent] as const);
const click = (el: Element) => fireEvent.click(el);

const ALL: Record<string, Reply> = {
  [HERE]: near,
  [HERE_ROUNDED]: near,
  [destinationsUrl([28325262])]: destinations,
  [destinationsUrl([28325262, 28325460])]: destinationsTwo,
  [geocodeUrl("Rua do Exemplo")]: geoRuaExemplo,
  [stopsNearUrl(RUA_EXEMPLO, 300)]: nearExemplo,
  "/api/journeys*": () => new Response(JSON.stringify(sampleReal(Date.now())), { status: 200 }),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-11-29T15:00:00.000Z"));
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

describe("o fluxo inteiro: do ponto onde estou até o trajeto guardado", () => {
  it("de onde, para onde, as linhas, o nome, confirmar; grava e cai em Meus trajetos", async () => {
    const calls = stubApi(ALL);
    const locate = stubLocation(RIANI);
    navigate("/novo", { replace: true });
    render(<App />);

    // passo 1: nada é pedido antes do toque
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Novo trajeto");
    expect(stepLabel()).toBe("Passo 1 de 5");
    expect(question()).toBe("De onde você sai?");
    expect(locate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(button("Continuar").disabled).toBe(true);

    click(button(/Estou no ponto agora/));
    await flush();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([HERE_ROUNDED]);
    expect(param("modo")).toBe("aqui");
    expect(param("at")).toBe("-21.669012,-43.309471");
  });

  it("o caminho completo, com o trajeto gravado no formato combinado", async () => {
    const calls = stubApi(ALL);
    stubLocation(RIANI);
    navigate("/novo", { replace: true });
    render(<App />);
    click(button(/Estou no ponto agora/));
    await flush();

    // os dois lados da rua, cada um com o que passa nele e para onde; o que está a 0 m já vem marcado
    const pts = checks();
    expect(pts).toHaveLength(2);
    expect(pts[0]![0]).toBe("true");
    expect(pts[0]![1]).toContain("A · aqui");
    // o sentido (os próximos bairros) vem numa linha curta, acima do que passa no ponto
    const optA = screen.getAllByRole("checkbox")[0]!;
    expect(optA.querySelector(".pick-s")!.textContent).toBe("sentido Grama e Granjas Betania");
    expect(optA.querySelector(".pick-s")!.nextElementSibling).toBe(optA.querySelector(".pick-to"));
    // do outro lado quase tudo está chegando ao fim da linha (só 1 de 6 segue): sem linha de sentido, fica o "daqui:"
    expect(screen.getAllByRole("checkbox")[1]!.querySelector(".pick-s")).toBeNull();
    expect(pts[0]![1]).toContain("103, 105, 109 → Centro");
    expect(pts[0]![1]).toContain("151 → Passos");
    expect(pts[0]![1]).toContain("Rua Orlando Riani 336 · Filgueiras");
    expect(pts[1]![0]).toBe("false");
    expect(pts[1]![1]).toContain("B · a 60 m");
    expect(pts[1]![1]).toContain("→ Filgueiras");
    expect(param("pts")).toBe("28325262");
    expect(screen.getByRole("img", { name: /Posição dos 2 pontos/ })).toBeTruthy();

    // passo 2: os bairros do caminho, primeiro os de mais linhas; o filtro acha qualquer um
    click(button("Continuar"));
    await flush();
    expect(stepLabel()).toBe("Passo 2 de 5");
    expect(param("passo")).toBe("para-onde");
    expect(calls).toContain(destinationsUrl([28325262]));
    const options = screen.getAllByRole("radio");
    expect(options).toHaveLength(22);
    expect(options[0]!.textContent).toContain("Grama");
    expect(options[0]!.textContent).toContain("6 linhas: 100, 103, 105, 109, 151, 170");
    // a lista segue o caminho do ônibus; as ruas sem bairro vêm no fim, sob um subtítulo
    expect(screen.getByText(/A lista segue o caminho do ônibus/)).toBeTruthy();
    const names = options.map((o) => o.querySelector("b")!.textContent);
    expect(names.slice(0, 6)).toEqual(["Grama", "Granjas Betania", "Recanto dos Lagos", "Tabaporanga", "Parque Guarani", "Bandeirantes"]);
    expect(names.indexOf("Mariano Procópio")).toBeLessThan(names.indexOf("Centro"));
    expect(names.slice(17)).toEqual(["Rua Orlando Riani", "MG-353", "Rua Diomar Monteiro", "Via Local", "Avenida Barão do Rio Branco"]);
    const heading = screen.getByText("Ruas sem bairro");
    expect(heading.previousElementSibling).toBe(options[16]);
    expect(heading.nextElementSibling).toBe(options[17]);
    expect(button("Continuar").disabled).toBe(true);
    fireEvent.input(screen.getByLabelText("Filtrar pelo nome"), { target: { value: "CENTRO" } });
    expect(screen.getAllByRole("radio").map((o) => o.textContent)).toEqual(["Centro5 linhas: 100, 103, 105, 109, 151"]);
    click(screen.getByRole("radio"));
    expect(param("dest")).toBe("centro");

    // passo 3: em que parte do Centro (o bairro tem três ruas)
    click(button("Continuar"));
    await flush();
    expect(stepLabel()).toBe("Passo 3 de 6");
    expect(param("passo")).toBe("parte");
    expect(question()).toBe("Centro: em que parte?");
    expect(screen.getAllByRole("radio").map((o) => o.textContent)).toEqual([
      "Avenida Getúlio Vargas3 linhas passam aqui: 103, 105, 109",
      "Avenida Barão do Rio Branco2 linhas passam aqui: 100, 151",
      "BR-2672 linhas passam aqui: 100, 151",
      "Tanto faz, qualquer partetodas as 5 linhas do bairro",
    ]);
    expect(button("Continuar").disabled).toBe(true);
    click(screen.getAllByRole("radio")[0]!);
    expect(param("rua")).toBe("Avenida Getúlio Vargas");
    expect(param("fora")).toBe("100,151");

    // passo 4: as linhas do bairro inteiro; as da rua escolhida vêm marcadas, as outras não
    click(button("Continuar"));
    await flush();
    expect(stepLabel()).toBe("Passo 4 de 6");
    expect(question()).toBe("As linhas que fazem este caminho");
    expect(checks().map(([on, text]) => `${on} ${text}`)).toEqual([
      "false 100Centro / Filgueirassegue para Santa Luzia",
      "true ★103Centro / Filgueirassegue para Centro",
      "true ★105Centro / Filgueirassegue para Centro",
      "true ★109Centro / Grj. Triunfosegue para Centro",
      "false 151Filgueirassegue para Passos",
    ]);
    click(screen.getAllByRole("checkbox")[4]!); // a 151 também é minha
    expect(param("fora")).toBe("100");

    // passo 5: o nome, com duas sugestões (do bairro; a rua não entra no apelido)
    click(button("Continuar"));
    await flush();
    const name = screen.getByLabelText("O nome é seu: pode ser qualquer um") as HTMLInputElement;
    expect(name.value).toBe("Filgueiras → Centro");
    expect(Array.from(document.querySelectorAll(".chip")).map((c) => c.textContent)).toEqual(["Filgueiras → Centro", "Pra Centro"]);
    click(button("Pra Centro"));
    expect(param("nome")).toBe("Pra Centro");
    fireEvent.input(name, { target: { value: "Descendo" } });
    expect(document.querySelector(".nt-note")!.textContent).toContain("151 → Passos");

    // passo 6: o resumo e o guardar
    click(button("Continuar"));
    await flush();
    expect(stepLabel()).toBe("Passo 6 de 6");
    const sum = document.querySelector(".nt-sum")!;
    expect(sum.querySelector("h3")!.textContent).toBe("Descendo");
    expect(sum.textContent).toContain("Rua Orlando Riani 336 → Centro · Avenida Getúlio Vargas");
    expect(sum.textContent).toContain("chega a até 400 m de Centro · Avenida Getúlio Vargas");
    expect(Array.from(sum.querySelectorAll(".nc")).map((n) => n.textContent)).toEqual(["100+ nova", "103", "105", "109", "151"]);
    expect(readJourneys()).toEqual([]); // nada é gravado antes do Guardar

    click(button("Guardar"));
    await flush();
    expect(readJourneys()).toEqual([
      {
        id: "descendo",
        nickname: "Descendo",
        origin: { name: "Rua Orlando Riani 336", lat: -21.66901207, lng: -43.30947113, stopIds: [28325262] },
        // o destino guardado é a coordenada da RUA escolhida, não a do bairro
        destination: { name: "Centro · Avenida Getúlio Vargas", lat: -21.7598877, lng: -43.34699631 },
        destinationRadiusM: 400,
        myLines: ["103", "105", "109", "151"],
      },
    ]);
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?t=descendo");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Meus trajetos");
    expect(document.querySelector(".trh h2")!.textContent).toBe("Descendo");
    expect(calls.some((u) => u.startsWith("/api/journeys?") && u.includes("fromStops=28325262") && u.includes("toRadius=400"))).toBe(true);
  });

  it("dá para marcar mais de um ponto de embarque", async () => {
    const calls = stubApi(ALL);
    navigate("/novo?passo=de-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262", { replace: true });
    render(<App />);
    await flush();
    click(screen.getAllByRole("checkbox")[1]!);
    expect(param("pts")).toBe("28325262,28325460");
    click(button("Continuar"));
    await flush();
    expect(calls).toContain(destinationsUrl([28325262, 28325460]));
    expect(screen.getAllByRole("radio")).toHaveLength(23);
  });
});

describe("voltar e recarregar", () => {
  it("avançar empilha histórico; o voltar do aparelho recua um passo", async () => {
    stubApi(ALL);
    navigate("/novo?passo=de-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262", { replace: true });
    const before = window.history.length;
    render(<App />);
    await flush();
    click(button("Continuar"));
    await flush();
    expect(window.history.length).toBe(before + 1);
    expect(stepLabel()).toBe("Passo 2 de 5");
    // escolher dentro do passo não empilha
    click(screen.getAllByRole("radio")[0]!);
    expect(window.history.length).toBe(before + 1);

    // o que o navegador faz no voltar
    act(() => {
      window.history.replaceState(null, "", "/novo?passo=de-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await flush();
    expect(stepLabel()).toBe("Passo 1 de 5");
    expect(checks()[0]![0]).toBe("true");
  });

  it("o Voltar da tela desfaz o passo que esta visita empilhou; em quem chegou pela URL, recua sem sair do app", async () => {
    stubApi(ALL);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    navigate("/novo?passo=para-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262&dest=centro", { replace: true });
    render(<App />);
    await flush();
    click(button("Continuar")); // esta visita empilhou "linhas"
    await flush();
    click(button("Voltar"));
    expect(back).toHaveBeenCalledTimes(1);

    act(() => {
      window.history.replaceState(null, "", "/novo?passo=para-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262&dest=centro");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await flush();
    click(button("Voltar")); // este passo veio da URL: não há o que desfazer
    expect(back).toHaveBeenCalledTimes(1);
    expect(param("passo")).toBe("de-onde");
    expect(window.location.pathname).toBe("/novo");
  });

  it("recarregar no passo 2 mantém o ponto escolhido", async () => {
    const calls = stubApi(ALL);
    navigate("/novo?passo=para-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262", { replace: true });
    render(<App />);
    await flush();
    expect(stepLabel()).toBe("Passo 2 de 5");
    expect(calls).toEqual(expect.arrayContaining([HERE, destinationsUrl([28325262])]));
    expect(screen.getAllByRole("radio")).toHaveLength(22);
    click(button("Voltar"));
    await flush();
    expect(checks().map((c) => c[0])).toEqual(["true", "false"]);
  });

  it("recarregar no último passo refaz o resumo inteiro a partir da URL", async () => {
    stubApi(ALL);
    navigate("/novo?passo=confirmar&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262&dest=centro&fora=109,103&nome=Descendo", {
      replace: true,
    });
    render(<App />);
    await flush();
    const sum = document.querySelector(".nt-sum")!;
    expect(sum.querySelector("h3")!.textContent).toBe("Descendo");
    expect(Array.from(sum.querySelectorAll(".nc")).map((n) => n.textContent)).toEqual(["100", "103+ nova", "105", "109+ nova", "151"]);
  });

  it("pular etapa pela URL cai na primeira que falta", () => {
    expect(effectiveStep(readDraft("?passo=confirmar"))).toBe("de-onde");
    expect(effectiveStep(readDraft("?passo=nome&pts=1"))).toBe("para-onde");
    expect(effectiveStep(readDraft("?passo=nome&pts=1&dest=centro"))).toBe("nome");
    expect(effectiveStep(readDraft("?passo=qualquer&pts=1&dest=centro"))).toBe("de-onde");
  });

  it("Cancelar no primeiro passo volta para Meus trajetos sem gravar nada", async () => {
    stubApi(ALL);
    navigate("/novo", { replace: true });
    render(<App />);
    click(button("Cancelar"));
    await flush();
    expect(window.location.pathname).toBe("/");
    expect(readJourneys()).toEqual([]);
  });
});

describe("em que parte do bairro", () => {
  const AT2 = "modo=aqui&at=-21.66901207,-43.30947113&pts=28325262";

  it("bairro com uma rua só: o passo é pulado, e o contador fica em 5", async () => {
    stubApi(ALL);
    navigate(`/novo?passo=para-onde&${AT2}&dest=mariano+procopio`, { replace: true });
    render(<App />);
    await flush();
    expect(stepLabel()).toBe("Passo 2 de 5");
    click(button("Continuar"));
    await flush();
    expect(param("passo")).toBe("linhas");
    expect(stepLabel()).toBe("Passo 3 de 5");
    expect(question()).toBe("As linhas que fazem este caminho");
    click(button("Voltar"));
    await flush();
  });

  it("quem cai no passo 'parte' pela URL num bairro de uma rua só vê as linhas", async () => {
    stubApi(ALL);
    navigate(`/novo?passo=parte&${AT2}&dest=mariano+procopio`, { replace: true });
    render(<App />);
    await flush();
    expect(question()).toBe("As linhas que fazem este caminho");
  });

  it("'tanto faz' mantém a coordenada e o nome do bairro, com todas as linhas marcadas", async () => {
    stubApi(ALL);
    navigate(`/novo?passo=parte&${AT2}&dest=centro`, { replace: true });
    render(<App />);
    await flush();
    click(screen.getByRole("radio", { name: /Tanto faz/ }));
    expect(param("rua")).toBe("*");
    expect(param("fora")).toBeNull();
    for (let i = 0; i < 3; i++) {
      click(button("Continuar"));
      await flush();
    }
    click(button("Guardar"));
    await flush();
    const saved = readJourneys()[0]!;
    expect(saved.destination).toEqual({ name: "Centro", lat: -21.76205254, lng: -43.34960556 });
    expect(saved.myLines).toEqual(["100", "103", "105", "109", "151"]);
  });

  it("trocar o bairro desfaz a rua escolhida", async () => {
    stubApi(ALL);
    navigate(`/novo?passo=para-onde&${AT2}&dest=centro&rua=BR-267&fora=103,105,109`, { replace: true });
    render(<App />);
    await flush();
    click(screen.getAllByRole("radio")[0]!);
    expect(param("dest")).toBe("grama");
    expect(param("rua")).toBeNull();
    expect(param("fora")).toBeNull();
  });

  it("resposta antiga do servidor, sem as ruas: a tela segue sem o passo", async () => {
    stubApi({ ...ALL, [destinationsUrl([28325262])]: oldDestinationsJson });
    navigate(`/novo?passo=para-onde&${AT2}&dest=centro`, { replace: true });
    render(<App />);
    await flush();
    click(button("Continuar"));
    await flush();
    expect(stepLabel()).toBe("Passo 3 de 5");
  });

  it("com a rua guardada, Meus trajetos volta a dizer onde cada linha deixa (resposta real do servidor)", () => {
    const data = journeysGetulioJson as unknown as JourneyResponse;
    const journey = {
      id: "descendo",
      nickname: "Descendo",
      origin: { name: "Rua Orlando Riani 336", lat: -21.66901207, lng: -43.30947113, stopIds: [28325262] },
      destination: { name: "Centro · Avenida Getúlio Vargas", lat: -21.7598877, lng: -43.34699631 },
      destinationRadiusM: 400,
      myLines: ["151", "100"],
    };
    const { container } = render(
      <MyRoutesView
        journeys={[journey]}
        selectedId="descendo"
        states={{ descendo: { ...EMPTY_STATE, data } }}
        now={Date.parse(data.generatedAt)}
        online
        highlight="far"
        highlightHint=""
        location="on"
        onHighlight={() => {}}
        onAskLocation={() => {}}
        onSelect={() => {}}
        onRefresh={() => {}}
      />,
    );
    const drop = Object.fromEntries(
      Array.from(container.querySelectorAll(".busr")).map((r) => [r.querySelector(".num")!.textContent, r.querySelector(".desce")!.textContent]),
    );
    expect(drop).toEqual({
      "105": "desce em Av. Getúlio Vargas 501, no destino",
      "109": "desce em Av. Getúlio Vargas 501, no destino",
      "103": "desce em Av. Getúlio Vargas 501, no destino",
      "151": "desce em Av. Barão do Rio Branco 2288, a\u00a0361\u00a0m",
      "100": "desce em Av. Barão do Rio Branco 2288, a\u00a0361\u00a0m",
    });
  });
});

describe("não estou lá: dizer o endereço de onde saio", () => {
  const addresses = () => Array.from(screen.getByRole("group", { name: "Endereços encontrados" }).querySelectorAll("button"));

  it("digita o endereço, espera a pausa, escolhe a rua e vê os pontos em volta dela", async () => {
    const calls = stubApi(ALL);
    navigate("/novo", { replace: true });
    render(<App />);
    // a caixa de endereço está sempre no passo 1, fechada; não há mais o botão "buscar pelo nome"
    const input = screen.getByLabelText(BOX) as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(screen.queryByRole("button", { name: /buscar pelo nome/ })).toBeNull();
    fireEvent.input(input, { target: { value: "Ru" } });
    expect(screen.getByText("Digite pelo menos 3 letras.")).toBeTruthy();
    fireEvent.input(input, { target: { value: "Rua do Exemplo" } });
    await flush(200);
    expect(calls).toEqual([]); // ainda digitando: nada foi pedido
    await flush(200);
    expect(calls).toEqual([geocodeUrl("Rua do Exemplo")]);
    expect(param("q")).toBeNull(); // o que se digita não vai mais para a URL; só o lugar escolhido

    // duas ruas com o mesmo nome: o bairro é o que as separa
    expect(addresses().map((b) => b.textContent)).toEqual([
      "Rua do Exemplorua · Outro Bairro",
      "Rua do Exemplorua · Bairro Exemplo",
      "Estrada União e Indústria - LMG-874estrada · Graminha",
    ]);
    click(addresses()[1]!);
    await flush();
    expect(param("modo")).toBe("busca");
    expect(param("q")).toBe("Rua do Exemplo");
    expect(param("at")).toBe("-21.639758,-43.26857");
    expect(param("raio")).toBe("300");
    expect(calls).toEqual([geocodeUrl("Rua do Exemplo"), stopsNearUrl(RUA_EXEMPLO, 300)]);
    expect(calls.some((c) => c.startsWith("/api/places/search"))).toBe(false); // a busca no cadastro dos ônibus saiu daqui
    // longe do lugar, nenhum ponto vem marcado sozinho
    expect(checks().map((c) => c[0])).toEqual(["false", "false", "false", "false"]);
    expect(checks()[0]![1]).toContain("A · a 170 m");
    expect(screen.getByText("4 pontos a até 300 m")).toBeTruthy();
    // a rua é comprida: a tela oferece ajustar no mapa
    expect(screen.getByText(/É o meio da rua\./)).toBeTruthy();
    expect(button(`${BOX}: ajustar no mapa`).textContent).toBe("⌖ajustar");
    expect(readRecent().map((p) => p.name)).toEqual(["Rua do Exemplo"]);
  });

  it("recarregar com a saída dita por endereço: a caixa mostra o nome, e os pontos voltam", async () => {
    stubApi(ALL);
    navigate("/novo?passo=de-onde&modo=busca&q=Rua+do+Exemplo&at=-21.639758,-43.26857&raio=300&pts=90000002", { replace: true });
    render(<App />);
    await flush();
    expect((screen.getByLabelText(BOX) as HTMLInputElement).value).toBe("Rua do Exemplo");
    expect(checks().map((c) => c[0])).toEqual(["false", "true", "false", "false"]);
    // quem veio pela localização não tem lugar na caixa
    expect(draftPlace(readDraft("?modo=aqui&at=-21.6,-43.3"))).toBeNull();
    expect(draftPlace(readDraft("?modo=busca&at=-21.6,-43.3"))).toEqual({ name: "Lugar no mapa", lat: -21.6, lng: -43.3 });
  });

  it("enquanto a caixa está aberta, a lista de pontos do lugar anterior some; cancelar a devolve", async () => {
    stubApi(ALL);
    navigate("/novo?passo=de-onde&modo=busca&q=Rua+do+Exemplo&at=-21.639758,-43.26857&raio=300", { replace: true });
    render(<App />);
    await flush();
    expect(checks()).toHaveLength(4);
    act(() => (screen.getByLabelText(BOX) as HTMLInputElement).focus());
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    click(button("Cancelar: manter Rua do Exemplo"));
    expect(checks()).toHaveLength(4);
  });

  it("apontar a saída no mapa: o pino vira o lugar, com os pontos a até 300 m dele", async () => {
    const at = { lat: -21.6401, lng: -43.2691 };
    const calls = stubApi({ ...ALL, "/api/stops/near*": nearExemplo });
    vi.spyOn(window.history, "back").mockImplementation(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    navigate("/novo", { replace: true });
    render(<App />);
    click(button(`${BOX}: apontar no mapa`));
    await flush();
    expect(screen.getByRole("dialog").querySelector("h2")!.textContent).toBe(`${BOX}: aponte no mapa`);
    expect(maps[0]!.options).toMatchObject({ zoom: 13, pin: null, radiusM: 150 });
    act(() => maps[0]!.options.onPin(at));
    click(button("Usar este lugar"));
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(param("modo")).toBe("busca");
    expect(param("at")).toBe("-21.6401,-43.2691");
    expect(param("q")).toBe("Lugar no mapa");
    expect(param("raio")).toBe("300");
    expect(calls).toContain(stopsNearUrl(at, 300));
    expect(checks()).toHaveLength(4);
  });

  it("lugar guardado serve de saída com um toque; dar nome a um lugar não desfaz os pontos marcados", async () => {
    savePlace("Casa", RUA_EXEMPLO);
    stubApi(ALL);
    navigate("/novo", { replace: true });
    render(<App />);
    act(() => (screen.getByLabelText(BOX) as HTMLInputElement).focus());
    click(screen.getByRole("group", { name: "Lugares guardados" }).querySelector(".pick")!);
    await flush();
    expect(param("q")).toBe("Casa");
    expect(param("at")).toBe("-21.639758,-43.26857");
    click(screen.getAllByRole("checkbox")[1]!);
    expect(param("pts")).toBe("90000002");
    // renomear o lugar guardado muda só o nome na caixa
    click(button(`${BOX}: lugar guardado como Casa. Renomear ou remover`));
    fireEvent.input(screen.getByLabelText("O nome deste lugar"), { target: { value: "Minha casa" } });
    click(button("Guardar o nome"));
    await flush();
    expect(param("q")).toBe("Minha casa");
    expect(param("pts")).toBe("90000002");
  });

  it("resposta sem `towards` (servidor antigo): a lista de pontos segue só com o 'daqui:'", async () => {
    const old = { ...near, stops: near.stops.map(({ towards: _t, ...rest }) => rest) };
    stubApi({ ...ALL, [HERE]: old });
    navigate("/novo?passo=de-onde&modo=aqui&at=-21.66901207,-43.30947113", { replace: true });
    render(<App />);
    await flush();
    expect(checks()).toHaveLength(2);
    expect(document.querySelector(".pick-s")).toBeNull();
    expect(checks()[0]![1]).toContain("daqui: 103, 105, 109 → Centro");
  });

  it("endereço que o mapa não conhece: 'não achei', com o caminho de apontar no mapa", async () => {
    stubApi({ [geocodeUrl("zzzz")]: { query: "zzzz", results: [] } });
    navigate("/novo?modo=busca", { replace: true });
    render(<App />);
    fireEvent.input(screen.getByLabelText(BOX), { target: { value: "zzzz" } });
    await flush(400);
    expect(screen.getByText("Não achei esse endereço")).toBeTruthy();
    expect(button("⌖ Apontar no mapa")).toBeTruthy();
  });

  it("no passo 'para onde', quem prefere o endereço de chegada vai para o Explorar com esta saída", async () => {
    stubApi(ALL);
    navigate("/novo?passo=para-onde&modo=busca&q=Rua+do+Exemplo&at=-21.639758,-43.26857&raio=300&pts=90000002", { replace: true });
    render(<App />);
    await flush();
    click(button("Prefiro dizer o endereço de chegada, ou apontar no mapa"));
    await flush();
    expect(window.location.pathname).toBe("/explorar");
    expect(param("de")).toBe("-21.639758,-43.26857");
    expect(param("deNome")).toBe("Rua do Exemplo");
    expect(param("para")).toBeNull();
    // lá, a caixa do destino já está aberta
    expect(document.querySelector(".pf.open .pf-l")!.textContent).toBe("Para onde");
  });
});

describe("os estados", () => {
  it("localização negada: explica e oferece a busca", async () => {
    stubApi(ALL);
    stubLocation("denied");
    navigate("/novo", { replace: true });
    render(<App />);
    click(button(/Estou no ponto agora/));
    await flush();
    expect(screen.getByText("A localização está bloqueada para este app.")).toBeTruthy();
    expect(screen.getByText("Sem problema: diga o endereço de onde você sai, ou aponte no mapa.")).toBeTruthy();
    expect(param("modo")).toBe("busca");
    // a caixa de endereço já abre, com o cursor nela
    expect(document.querySelector(".pf.open .pf-l")!.textContent).toBe(BOX);
    expect(document.activeElement).toBe(screen.getByLabelText(BOX));
  });

  it("localização sem sinal: diz isso e também oferece a busca", async () => {
    stubApi(ALL);
    stubLocation("unavailable");
    navigate("/novo", { replace: true });
    render(<App />);
    click(button(/Estou no ponto agora/));
    await flush();
    expect(screen.getByText("Não consegui achar onde você está.")).toBeTruthy();
    expect(document.querySelector(".pf.open .pf-l")!.textContent).toBe(BOX);
  });

  it("nenhum ponto perto: oferece procurar mais longe, de 150 para 300 e para 600 m", async () => {
    const at = { lat: -21.5, lng: -43 };
    const empty = (radiusM: number) => ({ at, radiusM, stops: [] });
    const calls = stubApi({
      [stopsNearUrl(at, 150)]: empty(150),
      [stopsNearUrl(at, 300)]: empty(300),
      [stopsNearUrl(at, 600)]: empty(600),
    });
    navigate("/novo?modo=aqui&at=-21.5,-43", { replace: true });
    render(<App />);
    await flush();
    expect(screen.getByText("Não achei ponto a 150 m")).toBeTruthy();
    click(button("Procurar até 300 m"));
    await flush();
    expect(param("raio")).toBe("300");
    expect(screen.getByText("Não achei ponto a 300 m")).toBeTruthy();
    click(button("Procurar até 600 m"));
    await flush();
    expect(screen.getByText("Não achei ponto a 600 m")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Procurar até/ })).toBeNull();
    expect(calls).toHaveLength(3);
    expect(button("Continuar").disabled).toBe(true);
  });

  it("carregando: esqueleto e a frase do que está sendo buscado", async () => {
    let release: (r: Response) => void = () => {};
    stubApi({ [HERE]: () => new Promise<Response>((resolve) => (release = resolve)) });
    navigate("/novo?modo=aqui&at=-21.66901207,-43.30947113", { replace: true });
    render(<App />);
    await flush();
    expect(screen.getByText("Procurando os pontos a até 150 m…")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Carregando" })).toBeTruthy();
    release(new Response(JSON.stringify(near)));
    await flush();
    expect(screen.queryByRole("status", { name: "Carregando" })).toBeNull();
    expect(checks()).toHaveLength(2);
  });

  it("servidor fora do ar: diz quem falhou e deixa tentar de novo", async () => {
    let up = false;
    const calls = stubApi({
      [HERE]: () => {
        if (!up) throw new TypeError("failed to fetch");
        return new Response(JSON.stringify(near));
      },
    });
    navigate("/novo?modo=aqui&at=-21.66901207,-43.30947113", { replace: true });
    render(<App />);
    await flush();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Não consegui buscar os pontos.");
    expect(alert.textContent).toContain("é o servidor do app");
    up = true;
    click(button("Tentar de novo"));
    await flush();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(checks()).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it("erro ao buscar os bairros do caminho", async () => {
    stubApi({ [HERE]: near, [destinationsUrl([28325262])]: () => new Response(JSON.stringify({ error: "Sem índice." }), { status: 503 }) });
    navigate("/novo?passo=para-onde&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262", { replace: true });
    render(<App />);
    await flush();
    expect(screen.getByRole("alert").textContent).toContain("Não consegui buscar os bairros do caminho.");
    expect(button("Continuar").disabled).toBe(true);
  });

  it("sem rede: a tela diz que este fluxo precisa de rede", async () => {
    stubApi(ALL);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    navigate("/novo", { replace: true });
    render(<App />);
    await flush();
    expect(screen.getByText("Guardar um trajeto precisa de rede: os pontos e os bairros vêm do servidor.")).toBeTruthy();
  });

  it("nome vazio não deixa continuar", async () => {
    stubApi(ALL);
    navigate("/novo?passo=nome&modo=aqui&at=-21.66901207,-43.30947113&pts=28325262&dest=centro&nome=", { replace: true });
    render(<App />);
    await flush();
    expect((screen.getByLabelText("O nome é seu: pode ser qualquer um") as HTMLInputElement).value).toBe("");
    expect(button("Continuar").disabled).toBe(true);
  });
});

describe("o rascunho na URL", () => {
  it("vai e volta da query sem perder nada", () => {
    const q = "?passo=linhas&modo=busca&q=orlando&at=-21.67,-43.29&raio=300&pts=1,2&dest=centro&rua=Avenida+Get%C3%BAlio+Vargas&fora=109,103&nome=Pra+casa";
    const d = readDraft(q);
    expect(d).toEqual({
      step: "linhas",
      mode: "busca",
      q: "orlando",
      at: { lat: -21.67, lng: -43.29 },
      radiusM: 300,
      stopIds: [1, 2],
      dest: "centro",
      street: "Avenida Getúlio Vargas",
      off: ["109", "103"],
      name: "Pra casa",
      destAt: null,
      destName: null,
      only: null,
      fromRadiusM: null,
    });
    expect(readDraft(draftQuery(d))).toEqual(d);
  });

  it("query vazia ou estragada vira um rascunho em branco", () => {
    const blank = { step: "de-onde", mode: null, q: "", at: null, radiusM: 150, stopIds: [], dest: null, street: null, off: [], name: null, destAt: null, destName: null, only: null, fromRadiusM: null };
    expect(readDraft("")).toEqual(blank);
    expect(readDraft("?passo=xx&modo=yy&at=abc&raio=-3&pts=a,,0")).toEqual(blank);
  });
});

describe("as contas do fluxo", () => {
  const stopA = near.stops[0]!;
  const stopB = near.stops[1]!;
  const centro = destinations.destinations.find((d) => d.id === "centro")!;

  it("agrupa o que passa no ponto pelo destino, o grupo maior primeiro", () => {
    expect(groupHeadings(stopA.lines)).toEqual([
      { destination: "Centro", lines: ["103", "105", "109"] },
      { destination: "Passos", lines: ["151"] },
      { destination: "Santa Luzia ou Avenida Barão do Rio Branco", lines: ["100"] },
      { destination: "Via Local", lines: ["170"] },
    ]);
    expect(groupHeadings(stopB.lines)[0]).toEqual({ destination: "Filgueiras", lines: ["100", "103", "105", "151", "170"] });
  });

  it("as linhas do destino, em ordem de número, e as sugestões de nome", () => {
    expect(linesOf(centro).map((l) => l.number)).toEqual(["100", "103", "105", "109", "151"]);
    expect(nameSuggestions([stopA], centro)).toEqual(["Filgueiras → Centro", "Pra Centro"]);
  });

  it("monta o trajeto: dois pontos de embarque, linhas desmarcadas de fora, id que não repete", () => {
    const j = buildJourney({ nickname: "  Pro Centro  ", stops: [stopA, stopB], destination: centro, off: ["109"], takenIds: ["pro-centro"], now: 1000 });
    expect(j.id).toBe("pro-centro-rs");
    expect(j.nickname).toBe("Pro Centro");
    expect(j.origin.stopIds).toEqual([28325262, 28325460]);
    expect(j.myLines).toEqual(["100", "103", "105", "151"]);
    expect(buildJourney({ nickname: "Àté lá!", stops: [stopA], destination: centro, off: [], takenIds: [], now: 1 }).id).toBe("ate-la");
  });

  it("filtro sem acento e sem caixa; posição relativa com o norte para cima", () => {
    expect(fold("  Poço RICO ")).toBe("poco rico");
    const o = offsetM(stopA, stopB);
    expect(o.y).toBeLessThan(0); // o ponto B fica ao sul
    expect(o.x).toBeLessThan(0); // e a oeste
    expect(Math.abs(Math.hypot(o.x, o.y) - stopB.distanceM)).toBeLessThan(2);
  });
});

describe("sem trajetos", () => {
  it("a tela vazia de Meus trajetos leva a /novo", async () => {
    stubApi(ALL);
    saveJourneys([]);
    navigate("/", { replace: true });
    render(<App />);
    click(screen.getByRole("link", { name: "Criar meu primeiro trajeto" }));
    await flush();
    expect(window.location.pathname).toBe("/novo");
    expect(question()).toBe("De onde você sai?");
  });
});
