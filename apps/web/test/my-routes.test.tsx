import { act, fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJourney, journeyUrl, readLastResult, saveLastResult } from "../src/api/journeys.ts";
import type { JourneyResponse } from "../src/api/journeys-types.ts";
import { App } from "../src/app.tsx";
import {
  AUTO_REFRESH_MS,
  createJourneysController,
  EMPTY_STATE,
  type JourneyState,
  MIN_INTERVAL_MS,
  requestOf,
} from "../src/journeys/controller.ts";
import { DEV_JOURNEYS, seedDevJourneys } from "../src/journeys/dev-seed.ts";
import { locationStore } from "../src/journeys/geo.ts";
import {
  at,
  BOARDING,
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
import { readJourneys, saveJourneys } from "../src/journeys/saved.ts";
import { MyRoutesView, type MyRoutesViewProps } from "../src/pages/MyRoutes.tsx";
import { navigate, syncPathFromLocation } from "../src/router/router.tsx";

const SEC = 1000;
const MIN = 60 * SEC;

const ok = (data: JourneyResponse, receivedAt = SAMPLE_NOW): JourneyState => ({
  ...EMPTY_STATE,
  data,
  receivedAt,
  lastAttemptAt: receivedAt,
});

function view(over: Partial<MyRoutesViewProps> = {}) {
  const props: MyRoutesViewProps = {
    journeys: SAMPLE_JOURNEYS,
    selectedId: "descendo",
    states: { descendo: ok(sampleReal()) },
    now: SAMPLE_NOW,
    online: true,
    highlight: "far",
    highlightHint: "você está a 650 m dele",
    location: "on",
    onHighlight: () => {},
    onAskLocation: () => {},
    onSelect: () => {},
    onRefresh: () => {},
    ...over,
  };
  return render(<MyRoutesView {...props} />);
}

/** As linhas de ônibus do trajeto em destaque, como a pessoa lê. */
function rows(container: Element) {
  return Array.from(container.querySelectorAll(".busr")).map((el) => ({
    el,
    line: el.querySelector(".num")!.textContent,
    big: el.querySelector(".pri")!.textContent,
    badge: el.querySelector(".bdg")!.textContent,
    isNew: el.querySelector(".tagn") !== null,
    text: el.textContent ?? "",
    kind: el.className.replace("busr ", ""),
  }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  locationStore.set({ status: "idle", position: null });
  syncPathFromLocation();
});

describe("o destaque: a hora ou os pontos", () => {
  it("longe do ponto, a hora é o que se lê primeiro", () => {
    const { container } = view({ highlight: "far" });
    const r = rows(container);
    expect(r).toHaveLength(4);
    expect(r[0]!.big).toBe("previsão14:08");
    expect(r[0]!.text).toContain("a 5 pontos · visto há 40 s");
    expect(r[0]!.text).toContain("pode errar");
    expect(r[0]!.badge).toBe("de verdade");
  });

  it("no ponto, com ônibus de verdade, os pontos são o que se lê primeiro", () => {
    const { container } = view({ highlight: "at", highlightHint: "você está a 20 m dele" });
    const r = rows(container);
    expect(r[0]!.big).toBe("a 5 pontos");
    expect(r[0]!.text).toContain("previsão 14:08");
    expect(r[0]!.text).toContain("pode errar");
    expect(r[0]!.text).toContain("visto há 40 s");
    expect(r[1]!.big).toBe("a 9 pontos");
  });

  it("partida de tabela é sempre a hora, nos dois destaques, e nunca fala em pontos", () => {
    for (const highlight of ["far", "at"] as const) {
      const { container, unmount } = view({ highlight });
      const table = rows(container)[2]!;
      expect(table.line).toBe("103");
      expect(table.big).toBe("tabela14:25");
      expect(table.badge).toBe("só tabela");
      expect(table.kind).toBe("tab");
      expect(table.text).not.toMatch(/ponto[s ]|visto|pode errar/);
      unmount();
    }
  });

  it("ônibus de verdade e tabela diferem pela borda e pelo selo, não só pela cor", () => {
    const { container } = view();
    const r = rows(container);
    expect(r.map((x) => x.kind)).toEqual(["live", "live", "tab", "tab"]);
    expect(r.map((x) => x.badge)).toEqual(["de verdade", "de verdade", "só tabela", "só tabela"]);
  });

  it("o botão ativo do seletor diz o motivo", () => {
    view({ highlight: "far", highlightHint: "não sei onde você está" });
    const active = screen.getByRole("radio", { checked: true });
    expect(active.textContent).toBe("Longe · a horanão sei onde você está");
    expect(screen.getByRole("radio", { checked: false }).textContent).toBe("No ponto · os pontos");
  });

  it("trocar à mão avisa quem controla a tela", () => {
    const onHighlight = vi.fn();
    view({ onHighlight });
    fireEvent.click(screen.getByRole("radio", { name: /No ponto/ }));
    expect(onHighlight).toHaveBeenCalledWith("at");
  });
});

describe("cada ônibus", () => {
  it("uma linha de ônibus por linha, em ordem de quem passa antes, com a seguinte dela pequena", () => {
    const { container } = view();
    const r = rows(container);
    expect(r.map((x) => x.line)).toEqual(["151", "105", "103", "100"]);
    expect(r.map((x) => x.el.querySelector(".after")!.textContent)).toEqual([
      "depois 16:20",
      "depois 15:30",
      "depois 16:00",
      "depois 21:21",
    ]);
  });

  it("as linhas da pessoa nunca ficam de fora porque outra linha passa duas vezes antes", () => {
    const r = response([
      option({ number: "105", name: "Centro / Filgueiras", deps: [tableDep(at("14:10")), tableDep(at("14:20")), tableDep(at("14:30"))] }),
      option({ number: "103", name: "Centro / Filgueiras", deps: [tableDep(at("14:15"))] }),
      option({ number: "151", name: "Filgueiras", deps: [tableDep(at("21:53"))] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("05:31", 1), true)] }),
    ]);
    const { container } = view({ states: { descendo: ok(r) } });
    expect(rows(container).map((x) => `${x.line} ${x.big}`)).toEqual([
      "105 tabela14:10",
      "103 tabela14:15",
      "151 tabela21:53",
      "100 amanhã 05:31",
    ]);
  });

  it("até 5 linhas aparecem todas; acima disso, as 5 primeiras e 'ver as outras N', que abre o resto no lugar", () => {
    const many = response(
      ["101", "102", "103", "104", "105", "106", "107"].map((n, i) =>
        option({ number: n, name: "Linha " + n, deps: [tableDep(at("14:" + String(10 + i)))] }),
      ),
    );
    const { container } = view({ states: { descendo: ok(many) } });
    expect(rows(container).map((x) => x.line)).toEqual(["101", "102", "103", "104", "105"]);
    fireEvent.click(screen.getByRole("button", { name: "ver as outras 2" }));
    expect(rows(container).map((x) => x.line)).toEqual(["101", "102", "103", "104", "105", "106", "107"]);
    expect(screen.queryByRole("button", { name: /ver as outras/ })).toBeNull();
  });

  it('a linha que a pessoa não marcou leva "+ nova"', () => {
    const { container } = view();
    expect(rows(container).map((r) => [r.line, r.isNew])).toEqual([
      ["151", false],
      ["105", true],
      ["103", true],
      ["100", false],
    ]);
  });

  it("diz o nome da linha na base e onde ela deixa", () => {
    const { container } = view();
    const r = rows(container);
    expect(r[0]!.el.querySelector(".dado")!.textContent).toBe("Filgueiras");
    expect(r[0]!.el.querySelector(".desce")!.textContent).toBe("desce em Av. Barão do Rio Branco 2004, a\u00a0270\u00a0m");
    expect(r[1]!.el.querySelector(".desce")!.textContent).toBe("desce em Av. Getúlio Vargas 501, a\u00a0137\u00a0m");
  });

  it("o rodapé só diz o que é do trajeto inteiro: o último de hoje", () => {
    const { container } = view();
    expect(container.querySelector(".tfoot")!.textContent).toBe("último de hoje: 151 21:53");
  });

  it("acabou por hoje: os primeiros de amanhã e a frase", () => {
    const { container } = view({ states: { descendo: ok(sampleEnded(), at("22:40")) }, now: at("22:40") });
    const r = rows(container);
    // um aviso único em cima, e as linhas só com a hora (sem repetir "amanhã")
    expect(screen.getByText("Acabou por hoje. Estes são os primeiros de amanhã.")).toBeTruthy();
    expect(r.map((x) => `${x.line} ${x.big}`)).toEqual(["105 tabela04:14", "151 tabela05:18", "100 tabela05:31"]);
    expect(r[1]!.el.querySelector(".after")!.textContent).toBe("depois 08:03");
    expect(r.map((x) => x.badge)).toEqual(["só tabela", "só tabela", "só tabela"]);
    expect(container.textContent).not.toContain("amanhã 0");
    expect(container.querySelector(".tfoot")).toBeNull();
  });

  it("só tabela às 21:24: o último de hoje continua dito", () => {
    const { container } = view({ states: { descendo: ok(sampleTable(), at("21:24")) }, now: at("21:24") });
    const r = rows(container);
    expect(r.map((x) => `${x.line} ${x.big}`)).toEqual(["105 tabela21:25", "103 tabela21:44", "151 tabela21:53", "100 amanhã 05:31"]);
    expect(r[0]!.el.querySelector(".after")!.textContent).toBe("depois amanhã 04:14");
    expect(screen.queryByText(/Acabou por hoje/)).toBeNull();
    expect(container.querySelector(".tfoot")!.textContent).toBe("último de hoje: 151 21:53");
  });
});

describe("o dado envelhece em três degraus", () => {
  it("até um minuto e meio: presente", () => {
    const { container } = view({ now: SAMPLE_NOW + 40 * SEC });
    expect(rows(container)[0]!.text).toContain("visto há 1 min");
    expect(rows(container)[0]!.kind).toBe("live");
  });

  it("alguns minutos: o verbo vai para o passado e a borda muda", () => {
    const { container } = view({ now: SAMPLE_NOW + 3 * MIN });
    const r = rows(container)[0]!;
    expect(r.big).toBe("estava a 5 pontos");
    expect(r.kind).toBe("old");
    expect(r.badge).toBe("dado antigo");
    expect(r.text).toContain("visto às 13:57 · previsão 14:08 · pode errar");
  });

  it("mais de cinco minutos: sem sinal, sobra a hora, com borda de tabela", () => {
    const { container } = view({ now: SAMPLE_NOW + 7 * MIN });
    const r = rows(container)[0]!;
    expect(r.big).toBe("previsão14:08");
    expect(r.kind).toBe("tab");
    expect(r.badge).toBe("sem sinal");
    expect(r.text).toContain("o ônibus não é visto desde 13:57");
    expect(r.text).not.toMatch(/a 5 pontos/);
  });
});

describe("os estados", () => {
  it("carregando, sem dado: esqueleto", () => {
    const { container } = view({ states: { descendo: { ...EMPTY_STATE, loading: true } } });
    expect(screen.getByRole("status", { name: "Carregando" })).toBeTruthy();
    expect(rows(container)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Atualizar/ }).textContent).toContain("buscando…");
  });

  it("carregando, com dado anterior: o dado fica na tela", () => {
    const { container } = view({ states: { descendo: { ...ok(sampleReal()), loading: true } } });
    expect(rows(container)).toHaveLength(4);
    expect(screen.queryByRole("status", { name: "Carregando" })).toBeNull();
    expect(screen.getByRole("button", { name: /Atualizar/ }).textContent).toContain("buscando…");
  });

  it("vazio: leva a Novo trajeto", () => {
    view({ journeys: [], states: {} });
    expect(screen.getByText("Nenhum trajeto guardado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Criar meu primeiro trajeto" }).getAttribute("href")).toBe("/novo");
    expect(screen.getByRole("link", { name: "Explorar sem guardar" }).getAttribute("href")).toBe("/explorar");
    expect(screen.queryByRole("button", { name: /Atualizar/ })).toBeNull();
  });

  it("erro do servidor do app, sem dado: diz quem falhou e deixa tentar de novo", () => {
    const onRefresh = vi.fn();
    const { container } = view({
      states: { descendo: { ...EMPTY_STATE, failure: { ok: false, reason: "network" }, lastAttemptAt: SAMPLE_NOW } },
      onRefresh,
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Não consegui falar com o servidor do app.");
    expect(rows(container)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("erro com dado anterior: o erro e, embaixo, o que se sabia", () => {
    const { container } = view({
      states: { descendo: { ...ok(sampleReal()), failure: { ok: false, reason: "server", status: 500 } } },
      now: SAMPLE_NOW + 3 * MIN,
    });
    expect(screen.getByRole("alert").textContent).toContain("O servidor do app respondeu com erro.");
    expect(screen.getByRole("alert").textContent).toContain("Abaixo, o que eu sabia às 13:58.");
    expect(rows(container)[0]!.big).toBe("estava a 5 pontos");
  });

  it("a base da cidade falhou: o servidor respondeu com dado de reserva, e a tela diz", () => {
    view({ states: { descendo: ok({ ...sampleReal(), freshness: { oldestLiveAgeSeconds: 40, anyStale: true } }) } });
    expect(screen.getByText("A base da cidade não respondeu agora.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("resultado incompleto: avisa que ainda está conhecendo o lugar e mostra o que já sabe", () => {
    const incomplete = response([option({ number: "151", name: "Filgueiras", deps: [tableDep(at("14:10"))] })], {
      complete: false,
    });
    const { container } = view({ states: { descendo: ok(incomplete) } });
    expect(screen.getByText("Ainda estou conhecendo as linhas deste lugar.")).toBeTruthy();
    expect(rows(container).map((r) => r.line)).toEqual(["151"]);
  });

  it("sem rede: o último dado, no passado, com a hora dele", () => {
    const { container } = view({
      states: { descendo: { ...ok(sampleReal()), fromCache: true } },
      now: SAMPLE_NOW + 3 * MIN,
      online: false,
    });
    expect(screen.getByText("Isto é o que eu sabia às 13:58, quando ainda havia rede.")).toBeTruthy();
    expect(rows(container)[0]!.big).toBe("estava a 5 pontos");
    expect(rows(container)[0]!.text).toContain("visto às 13:57");
    const refresh = screen.getByRole("button", { name: /Atualizar/ }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    expect(refresh.textContent).toContain("sem rede · dado das 13:58:20 · há 3 min");
  });

  it("sem rede e sem nada guardado: diz isso, em vez de tela em branco", () => {
    view({ states: {}, online: false });
    expect(screen.getByText("Nada guardado deste trajeto")).toBeTruthy();
  });

  it("nenhuma linha direta", () => {
    view({ states: { descendo: ok(response([])) } });
    expect(screen.getByText("Nenhuma linha vai deste ponto ao destino sem troca de ônibus.")).toBeTruthy();
  });

  it("Atualizar carrega a hora do dado", () => {
    view();
    expect(screen.getByRole("button", { name: /Atualizar/ }).textContent).toBe("↻ Atualizardado das 13:58:20");
  });
});

describe("a localização só depois de um toque", () => {
  it("sem localização, a tela convida; o toque é que pede", () => {
    const onAskLocation = vi.fn();
    view({ location: "idle", highlightHint: "não sei onde você está", onAskLocation });
    expect(onAskLocation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Usar minha localização" }));
    expect(onAskLocation).toHaveBeenCalledTimes(1);
  });

  it("com a localização, o convite some", () => {
    view({ location: "on" });
    expect(screen.queryByRole("button", { name: "Usar minha localização" })).toBeNull();
  });

  it("negada: explica e manda trocar à mão, sem botão", () => {
    view({ location: "denied" });
    expect(screen.getByText(/A localização está bloqueada/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /localização/ })).toBeNull();
  });
});

describe("os outros trajetos", () => {
  it("aparecem compactos, com a próxima passagem, e o toque escolhe", () => {
    const onSelect = vi.fn();
    const back = response([option({ number: "151", name: "Filgueiras", deps: [tableDep(at("15:05"))] })]);
    view({ states: { descendo: ok(sampleReal()), voltando: ok(back) }, onSelect });
    const other = screen.getByRole("button", { name: /Voltando/ });
    expect(other.textContent).toBe("Voltando→ Filgueiras151 · 15:05tabela");
    fireEvent.click(other);
    expect(onSelect).toHaveBeenCalledWith("voltando");
  });
});

describe("a gaveta de detalhe de uma linha", () => {
  const dialog = () => screen.getByRole("dialog");
  const times = (title: string) => {
    const h = Array.from(dialog().querySelectorAll("h3")).find((x) => x.textContent === title);
    return h ? Array.from(h.nextElementSibling!.querySelectorAll("li")).map((li) => `${li.className} ${li.firstChild!.textContent}`) : null;
  };

  it("fechada por padrão; tocar numa linha pede para abrir", () => {
    const onOpenLine = vi.fn();
    const { container } = view({ onOpenLine });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(container.querySelectorAll(".busb")[1]!);
    expect(onOpenLine).toHaveBeenCalledWith("105");
  });

  it("com ônibus de verdade: linha, trajeto, embarque e descida, a fila e as passagens do dia", () => {
    view({ openLine: "151" });
    const d = dialog();
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(d.querySelector("h2")!.textContent).toBe("151 Filgueiras");
    expect(d.textContent).toContain("no trajeto Descendo");
    expect(d.textContent).toContain("embarca em Rua Orlando Riani 336");
    expect(d.textContent).toContain("desce em Av. Barão do Rio Branco 2004, a 270\u00a0m do destino");
    // a fila é esquemática: 4 pontos no meio, o quinto é o da pessoa, e nenhum nome de ponto inventado
    const fila = screen.getByRole("img", { name: "ônibus a 5 pontos do seu ponto" });
    expect(fila.querySelectorAll(".fila-p")).toHaveLength(4);
    expect(fila.textContent).toBe("ônibusvocê");
    expect(d.textContent).toContain("a 5 pontos · visto há 40 s · previsão 14:08 pode errar");
    expect(times("Hoje neste ponto")).toEqual(["l 14:08", "t 16:20", "t 21:53"]);
    expect(times("Amanhã")).toBeNull();
  });

  it("fila comprida resume o meio em vez de desenhar dezenas de pontos", () => {
    const far = response([
      option({ number: "151", name: "Filgueiras", deps: [realDep(at("14:40"), { stopsAway: 31, gpsAtMs: SAMPLE_NOW - 20 * SEC })] }),
    ]);
    view({ states: { descendo: ok(far) }, openLine: "151" });
    const fila = screen.getByRole("img", { name: "ônibus a 31 pontos do seu ponto" });
    expect(fila.querySelectorAll(".fila-p")).toHaveLength(5);
    expect(fila.textContent).toBe("ônibus25 pontosvocê");
  });

  it("só tabela: sem fila, e diz que não há ônibus de verdade", () => {
    view({ openLine: "103" });
    expect(screen.queryByRole("img")).toBeNull();
    expect(dialog().textContent).toContain("Nenhum ônibus de verdade nesta linha agora: o próximo, 14:25, é horário de tabela.");
    expect(times("Hoje neste ponto")).toEqual(["t 14:25", "t 16:00"]);
  });

  it("dado antigo: o verbo vai para o passado; sem sinal: some a fila", () => {
    const old = view({ openLine: "151", now: SAMPLE_NOW + 3 * MIN });
    expect(dialog().textContent).toContain("estava a 5 pontos às 13:57 · previsão 14:08 pode errar");
    expect(screen.getByRole("img", { name: "ônibus a 5 pontos do seu ponto" }).querySelector(".fila-bus.old")).toBeTruthy();
    expect(times("Hoje neste ponto")![0]).toBe("o 14:08");
    old.unmount();

    view({ openLine: "151", now: SAMPLE_NOW + 7 * MIN });
    expect(dialog().textContent).toContain("o ônibus não é visto desde 13:57");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("sem rede: diz de quando é o dado", () => {
    view({ openLine: "151", online: false, now: SAMPLE_NOW + 3 * MIN });
    expect(dialog().textContent).toContain("Sem rede: isto é o que eu sabia às 13:58.");
  });

  it("as passagens de amanhã vêm separadas", () => {
    view({ states: { descendo: ok(sampleTable(), at("21:24")) }, now: at("21:24"), openLine: "151" });
    expect(times("Hoje neste ponto")).toEqual(["t 21:53"]);
    expect(times("Amanhã")).toEqual(["t 05:18"]);
  });

  it("variantes: só aparecem quando há mais de uma, dizendo onde cada uma deixa", () => {
    const base = option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("14:40"))] });
    const two = {
      ...base,
      variants: [
        { ...base.variants[0]!, tripId: 1, headsign: "RESIDENCIAL SÃO LUIZ" },
        { ...base.variants[0]!, tripId: 2, headsign: "HOSP DR JOÃO PENIDO" },
      ],
    };
    const a = view({ states: { descendo: ok(response([two])) }, openLine: "100" });
    expect(Array.from(dialog().querySelectorAll(".drw-var li")).map((li) => li.textContent)).toEqual([
      "RESIDENCIAL SÃO LUIZ desce em Av. Barão do Rio Branco 2004, a 270\u00a0m",
      "HOSP DR JOÃO PENIDO desce em Av. Barão do Rio Branco 2004, a 270\u00a0m",
    ]);
    a.unmount();
    view({ openLine: "151" });
    expect(dialog().querySelector(".drw-var")).toBeNull();
  });

  it('"é uma das minhas linhas" mostra o estado e avisa o toque', () => {
    const onToggleMine = vi.fn();
    const mine = view({ openLine: "151", onToggleMine });
    const on = screen.getByRole("button", { name: /É uma das minhas linhas/ });
    expect(on.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(on);
    expect(onToggleMine).toHaveBeenCalledWith("151");
    mine.unmount();

    view({ openLine: "105", onToggleMine });
    expect(screen.getByRole("button", { name: /Marcar como minha linha/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("fecha pelo botão, por Esc e pelo toque fora", () => {
    const onCloseLine = vi.fn();
    const { container } = view({ openLine: "151", onCloseLine });
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(container.ownerDocument.querySelector(".drw-back")!);
    expect(onCloseLine).toHaveBeenCalledTimes(3);
  });

  it("o foco entra na gaveta, fica preso nela e volta para a linha ao fechar", async () => {
    function Host() {
      const [open, setOpen] = useState<string | null>(null);
      return (
        <MyRoutesView
          journeys={SAMPLE_JOURNEYS}
          selectedId="descendo"
          states={{ descendo: ok(sampleReal()) }}
          now={SAMPLE_NOW}
          online
          highlight="far"
          highlightHint=""
          location="on"
          onHighlight={() => {}}
          onAskLocation={() => {}}
          onSelect={() => {}}
          onRefresh={() => {}}
          openLine={open}
          onOpenLine={setOpen}
          onCloseLine={() => setOpen(null)}
        />
      );
    }
    const { container } = render(<Host />);
    const row = container.querySelectorAll<HTMLElement>(".busb")[0]!;
    row.focus();
    fireEvent.click(row);
    const close = screen.getByRole("button", { name: "Fechar" });
    const mine = screen.getByRole("button", { name: /minhas linhas/ });
    expect(document.activeElement).toBe(close);
    // Tab no último volta ao primeiro; Shift+Tab no primeiro vai ao último
    mine.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(mine);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await Promise.resolve();
    expect(document.activeElement).toBe(row);
  });

  it("linha que não está no trajeto: diz isso, em vez de gaveta vazia", () => {
    view({ openLine: "999" });
    expect(dialog().textContent).toContain("Não tenho dado desta linha neste trajeto agora.");
  });
});

/* ---------- a tela ligada: armazenamento, URL, API, relógio ---------- */

function stubFetch(data: () => JourneyResponse) {
  const fn = vi.fn(async (_url: string) => new Response(JSON.stringify(data()), { status: 200 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const title = () => document.querySelector(".trh h2")!.textContent;

describe("a tela ligada", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SAMPLE_NOW);
  });

  it("sem trajetos: o vazio de verdade, sem semente entrando sozinha e sem pedido à rede", () => {
    const fetchMock = stubFetch(sampleReal);
    navigate("/", { replace: true });
    render(<App />);
    expect(readJourneys()).toEqual([]);
    expect(screen.getByText("Nenhum trajeto guardado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Criar meu primeiro trajeto" }).getAttribute("href")).toBe("/novo");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a semente só entra quando alguém pede (o botão da vitrine), e não repete o que já existe", () => {
    expect(seedDevJourneys()).toBe(2);
    expect(readJourneys().map((j) => j.id)).toEqual(["descendo", "voltando"]);
    expect(seedDevJourneys()).toBe(0);
    saveJourneys([DEV_JOURNEYS[1]!]);
    expect(seedDevJourneys()).toBe(1);
    expect(readJourneys().map((j) => j.id)).toEqual(["voltando", "descendo"]);
  });

  it("busca cada trajeto guardado pelo contrato e mostra os ônibus", async () => {
    const fetchMock = stubFetch(sampleReal);
    saveJourneys(DEV_JOURNEYS);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    expect(screen.getByRole("status", { name: "Carregando" })).toBeTruthy();
    await flush();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/journeys?from=-21.66901207,-43.30947113&fromStops=28325262&to=-21.75901604,-43.34794617&toRadius=400",
      "/api/journeys?from=-21.75901604,-43.34794617&to=-21.66901207,-43.30947113&fromRadius=250&toRadius=400",
    ]);
    expect(title()).toBe("Descendo");
    expect(rows(container).map((r) => r.line)).toEqual(["151", "105", "103", "100"]);
    expect(readLastResult("descendo")!.data.generatedAt).toBe(sampleReal().generatedAt);
  });

  it("procurar pontos mais longe: amplia a origem do trajeto, grava a escolha e volta aos pontos escolhidos", async () => {
    const fetchMock = stubFetch(sampleReal);
    saveJourneys([DEV_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    render(<App />);
    await flush();
    const text = () => document.querySelector(".raio-t")!.textContent;
    const lastUrl = () => fetchMock.mock.calls.at(-1)![0];
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    // trajeto antigo, com pontos escolhidos e sem o campo: nada muda até a pessoa pedir
    expect(text()).toBe("Procurando só nos pontos de embarque escolhidos.");
    expect(screen.queryByRole("button", { name: /Voltar/ })).toBeNull();

    fireEvent.click(btn("Procurar pontos mais longe (até 500 m)"));
    await flush();
    expect(readJourneys()[0]!.originRadiusM).toBe(500);
    expect(readJourneys()[0]!.origin.stopIds).toEqual([28325262]); // os pontos escolhidos ficam guardados
    expect(lastUrl()).toBe("/api/journeys?from=-21.66901207,-43.30947113&to=-21.75901604,-43.34794617&fromRadius=500&toRadius=400");
    expect(text()).toBe("Procurando pontos de embarque a até 500 m da origem.");

    fireEvent.click(btn("Procurar pontos mais longe (até 1000 m)"));
    await flush();
    expect(readJourneys()[0]!.originRadiusM).toBe(1000);
    expect(lastUrl()).toContain("fromRadius=1000");
    expect(screen.queryByRole("button", { name: /Procurar pontos mais longe/ })).toBeNull();

    fireEvent.click(btn("Voltar aos pontos escolhidos"));
    await flush();
    expect(readJourneys()[0]).toEqual(DEV_JOURNEYS[0]);
    expect(lastUrl()).toContain("fromStops=28325262");
    expect(text()).toBe("Procurando só nos pontos de embarque escolhidos.");
  });

  it("trajeto que é um lugar (veio do Explorar): abre no raio guardado e volta a 250 m", async () => {
    const fetchMock = stubFetch(sampleReal);
    saveJourneys([{ ...DEV_JOURNEYS[1]!, originRadiusM: 1000 }]);
    navigate("/", { replace: true });
    render(<App />);
    await flush();
    expect(fetchMock.mock.calls[0]![0]).toContain("fromRadius=1000");
    expect(document.querySelector(".raio-t")!.textContent).toBe("Procurando pontos de embarque a até 1000 m da origem. É o mais longe que eu procuro.");
    fireEvent.click(screen.getByRole("button", { name: "Voltar a 250 m" }));
    await flush();
    expect(readJourneys()[0]!.originRadiusM).toBe(250);
    expect(fetchMock.mock.calls.at(-1)![0]).toContain("fromRadius=250");
    // trajeto antigo sem o campo e sem pontos: vale 250 m
    saveJourneys([DEV_JOURNEYS[1]!]);
    expect(readJourneys()[0]!.originRadiusM).toBeUndefined();
    // um raio estragado no armazenamento não entra
    localStorage.setItem("busu:trajetos", JSON.stringify({ version: 1, journeys: [{ ...DEV_JOURNEYS[1]!, originRadiusM: "longe" }] }));
    expect(readJourneys()).toEqual([]);
  });

  it("o trajeto escolhido vai para a URL e sobrevive a recarregar", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/", { replace: true });
    const first = render(<App />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Voltando/ }));
    expect(window.location.search).toBe("?t=voltando");
    expect(title()).toBe("Voltando");

    // recarregar: a tela nasce de novo e lê a URL
    first.unmount();
    syncPathFromLocation();
    render(<App />);
    await flush();
    expect(title()).toBe("Voltando");
    expect(screen.getByRole("button", { name: /Descendo/ })).toBeTruthy();
  });

  it("um id que não existe na URL cai no primeiro trajeto", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/?t=nao-existe", { replace: true });
    render(<App />);
    await flush();
    expect(title()).toBe("Descendo");
  });

  it("a idade do GPS anda sozinha, a cada 10 s, sem novo pedido", async () => {
    const fetchMock = stubFetch(sampleReal);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush();
    expect(rows(container)[0]!.text).toContain("visto há 40 s");
    await flush(10 * SEC);
    expect(rows(container)[0]!.text).toContain("visto há 50 s");
    await flush(10 * SEC);
    expect(rows(container)[0]!.text).toContain("visto há 1 min");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sem localização o destaque é a hora, e trocar à mão vale até sair da tela", async () => {
    stubFetch(sampleReal);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush();
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("Longe · a horanão sei onde você está");
    fireEvent.click(screen.getByRole("radio", { name: /No ponto/ }));
    expect(rows(container)[0]!.big).toBe("a 5 pontos");
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("No ponto · os pontosescolhido à mão");

    fireEvent.click(screen.getByRole("link", { name: "Explorar" }));
    fireEvent.click(screen.getByRole("link", { name: "Meus trajetos" }));
    await flush();
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("Longe · a horanão sei onde você está");
  });

  it("com a localização a até 80 m do ponto de embarque, o destaque vira os pontos sozinho", async () => {
    stubFetch(sampleReal);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush();
    // uns 650 m ao norte do ponto
    act(() => locationStore.set({ status: "on", position: { lat: BOARDING.lat + 0.00585, lng: BOARDING.lng } }));
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("Longe · a horavocê está a 650 m dele");
    expect(rows(container)[0]!.big).toBe("previsão14:08");
    // uns 20 m do ponto
    act(() => locationStore.set({ status: "on", position: { lat: BOARDING.lat + 0.00018, lng: BOARDING.lng } }));
    expect(screen.getByRole("radio", { checked: true }).textContent).toBe("No ponto · os pontosvocê está a 20 m dele");
    expect(rows(container)[0]!.big).toBe("a 5 pontos");
  });

  it("sem rede, com dado guardado no aparelho: mostra o guardado e não chama a rede", async () => {
    const fetchMock = stubFetch(sampleReal);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    saveLastResult("descendo", sampleReal(SAMPLE_NOW - 3 * MIN), SAMPLE_NOW - 3 * MIN);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush(40 * SEC);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Isto é o que eu sabia às 13:55, quando ainda havia rede.")).toBeTruthy();
    expect(rows(container)[0]!.kind).toBe("old");
    expect(rows(container)[0]!.big).toBe("estava a 5 pontos");
    expect(rows(container)[0]!.text).toContain("visto às 13:54");
  });

  it("erro ao buscar: diz que foi o servidor do app e tenta de novo sozinho depois", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () =>
      fail ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(sampleReal()), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush();
    expect(screen.getByRole("alert").textContent).toContain("O servidor do app respondeu com erro.");
    fail = false;
    await flush(AUTO_REFRESH_MS + SEC);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rows(container)).toHaveLength(4);
  });
});

describe("a gaveta ligada à URL e ao armazenamento", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SAMPLE_NOW);
  });

  it("tocar numa linha põe a gaveta na URL, empilhando histórico; recarregar reabre", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/?t=descendo", { replace: true });
    const before = window.history.length;
    const first = render(<App />);
    await flush();
    fireEvent.click(first.container.querySelectorAll(".busb")[0]!);
    expect(window.location.search).toBe("?t=descendo&linha=151");
    expect(window.history.length).toBe(before + 1);
    expect(screen.getByRole("dialog").querySelector("h2")!.textContent).toBe("151 Filgueiras");

    first.unmount();
    syncPathFromLocation();
    render(<App />);
    await flush();
    expect(screen.getByRole("dialog").querySelector("h2")!.textContent).toBe("151 Filgueiras");
  });

  it("o voltar do aparelho fecha a gaveta sem sair da tela", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/?t=descendo", { replace: true });
    const { container } = render(<App />);
    await flush();
    fireEvent.click(container.querySelectorAll(".busb")[0]!);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // o que o navegador faz no voltar: a URL anterior e um popstate
    act(() => {
      window.history.replaceState(null, "", "/?t=descendo");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(title()).toBe("Descendo");
  });

  it("fechar pelo botão desfaz a entrada do histórico que a abertura empilhou", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/", { replace: true });
    const { container } = render(<App />);
    await flush();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(container.querySelectorAll(".busb")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("quem chegou pela URL com a gaveta aberta fecha sem sair do app", async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/?t=descendo&linha=105", { replace: true });
    render(<App />);
    await flush();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(back).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?t=descendo");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it('"é uma das minhas linhas" grava no trajeto guardado, tira o "+ nova" e não faz novo pedido', async () => {
    const fetchMock = stubFetch(sampleReal);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/?linha=105", { replace: true });
    const { container } = render(<App />);
    await flush();
    expect(rows(container)[1]!.isNew).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Marcar como minha linha/ }));
    expect(readJourneys()[0]!.myLines).toEqual(["151", "100", "105"]);
    expect(rows(container)[1]!.isNew).toBe(false);
    expect(screen.getByRole("button", { name: /É uma das minhas linhas/ }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /É uma das minhas linhas/ }));
    expect(readJourneys()[0]!.myLines).toEqual(["151", "100"]);
    expect(rows(container)[1]!.isNew).toBe(true);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("editar um trajeto: renomear e remover", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SAMPLE_NOW);
  });
  const open = async () => {
    stubFetch(sampleReal);
    saveJourneys(SAMPLE_JOURNEYS);
    navigate("/?t=descendo", { replace: true });
    const r = render(<App />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Editar o trajeto Descendo" }));
    return r;
  };

  it("renomear grava no aparelho e muda o título, sem novo pedido", async () => {
    await open();
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("h2")!.textContent).toBe("Editar trajeto");
    const input = screen.getByLabelText("O nome deste trajeto") as HTMLInputElement;
    expect(input.value).toBe("Descendo");
    const save = screen.getByRole("button", { name: "Guardar o nome" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nada mudou ainda
    fireEvent.input(input, { target: { value: "  Pro trabalho " } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(title()).toBe("Pro trabalho");
    expect(readJourneys().map((j) => [j.id, j.nickname])).toEqual([
      ["descendo", "Pro trabalho"],
      ["voltando", "Voltando"],
    ]);
    await flush();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2); // os dois trajetos, uma vez cada; renomear não busca
  });

  it("nome vazio não pode ser guardado", async () => {
    await open();
    fireEvent.input(screen.getByLabelText("O nome deste trajeto"), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Guardar o nome" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("remover pede confirmação; desistir não apaga nada", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Remover este trajeto" }));
    expect(screen.getByRole("alert").textContent).toContain('Remover "Descendo"?');
    expect(readJourneys()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Não remover" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(readJourneys()).toHaveLength(2);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("confirmar remove do aparelho, e a tela passa para o trajeto que sobrou", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Remover este trajeto" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover" }));
    expect(readJourneys().map((j) => j.id)).toEqual(["voltando"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).toBe("");
    expect(title()).toBe("Voltando");
  });

  it("remover o último trajeto leva ao estado vazio", async () => {
    stubFetch(sampleReal);
    saveJourneys([SAMPLE_JOURNEYS[0]!]);
    navigate("/", { replace: true });
    render(<App />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Editar o trajeto Descendo" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover este trajeto" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover" }));
    expect(readJourneys()).toEqual([]);
    expect(screen.getByText("Nenhum trajeto guardado")).toBeTruthy();
  });

  it("Fechar e Esc fecham sem mexer em nada", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Editar o trajeto Descendo" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readJourneys()).toEqual(SAMPLE_JOURNEYS);
  });
});

describe("quando buscar", () => {
  const journeys = [SAMPLE_JOURNEYS[0]!];
  let visible = true;
  let online = true;
  let calls = 0;
  let reply: () => JourneyResponse;

  function controller() {
    return createJourneysController(journeys, {
      fetch: async () => {
        calls++;
        return { ok: true, data: reply() };
      },
      now: () => Date.now(),
      isVisible: () => visible,
      isOnline: () => online,
    });
  }
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SAMPLE_NOW);
    visible = true;
    online = true;
    calls = 0;
    reply = () => sampleReal(Date.now());
  });

  it("40 trajetos: 5 por vez, 30 por minuto, e todos são buscados; parar descarta a espera", async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...SAMPLE_JOURNEYS[0]!, id: `j${i}` }));
    let active = 0;
    let max = 0;
    const startedAt: number[] = [];
    const c = createJourneysController(
      many,
      {
        fetch: async () => {
          startedAt.push(Date.now());
          max = Math.max(max, ++active);
          await new Promise((resolve) => setTimeout(resolve, 500));
          active--;
          return { ok: true, data: sampleReal(Date.now()) };
        },
        now: () => Date.now(),
        isVisible: () => true,
        isOnline: () => true,
      },
      { persist: false },
    );
    c.start();
    await tick(59_000);
    expect(startedAt).toHaveLength(30);
    expect(max).toBe(5);
    await tick(180_000);
    expect(many.every((j) => c.store.get()[j.id]!.data !== null)).toBe(true);
    for (const t of startedAt) expect(startedAt.filter((x) => x >= t && x < t + 60_000).length).toBeLessThanOrEqual(30);
    c.stop();
    const before = startedAt.length;
    await tick(120_000);
    expect(startedAt).toHaveLength(before);
    expect(Object.values(c.store.get()).some((s) => s.loading)).toBe(false);
  });

  it("servidor ocupado (429 ou 503): a falha diz isso, com a mensagem dele", async () => {
    for (const status of [429, 503]) {
      const fetchImpl = async () => new Response(JSON.stringify({ error: "Os horários estão ocupados agora." }), { status });
      expect(await fetchJourney({ to: { lat: 1, lng: 2 } }, { fetchImpl })).toEqual({
        ok: false,
        reason: "busy",
        status,
        message: "Os horários estão ocupados agora.",
      });
    }
  });

  it("sozinho, a cada 30 s", async () => {
    const c = controller();
    c.start();
    await tick(0);
    expect(calls).toBe(1);
    await tick(AUTO_REFRESH_MS - SEC);
    expect(calls).toBe(1);
    await tick(2 * SEC);
    expect(calls).toBe(2);
    await tick(AUTO_REFRESH_MS);
    expect(calls).toBe(3);
    c.stop();
  });

  it("nunca mais de um pedido a cada 20 s, nem pelo botão", async () => {
    const c = controller();
    c.start();
    await tick(0);
    expect(c.refresh()).toBe(0);
    await tick(MIN_INTERVAL_MS - SEC);
    expect(c.refresh()).toBe(0);
    expect(calls).toBe(1);
    await tick(SEC);
    expect(c.refresh()).toBe(1);
    await tick(0);
    expect(calls).toBe(2);
    c.stop();
  });

  it("para com a aba oculta e retoma quando ela volta", async () => {
    const c = controller();
    c.start();
    await tick(0);
    expect(calls).toBe(1);

    visible = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(5 * AUTO_REFRESH_MS);
    expect(calls).toBe(1);

    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(calls).toBe(2);
    await tick(AUTO_REFRESH_MS + SEC);
    expect(calls).toBe(3);
    c.stop();
  });

  it("a tela que nasce oculta busca UMA vez ao abrir; sozinha, só depois que fica visível", async () => {
    visible = false;
    const c = controller();
    c.start();
    await tick(0);
    expect(calls).toBe(1);
    await tick(5 * AUTO_REFRESH_MS);
    expect(calls).toBe(1);
    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(calls).toBe(2);
    c.stop();
  });

  it("aba que volta antes dos 30 s espera o resto, em vez de buscar na hora", async () => {
    const c = controller();
    c.start();
    await tick(0);
    visible = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(10 * SEC);
    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(calls).toBe(1);
    await tick(21 * SEC);
    expect(calls).toBe(2);
    c.stop();
  });

  it("depois de parar (sair da tela), não busca mais", async () => {
    const c = controller();
    c.start();
    await tick(0);
    c.stop();
    await tick(5 * AUTO_REFRESH_MS);
    expect(calls).toBe(1);
  });

  it("resultado incompleto: tenta de novo assim que os 20 s permitem", async () => {
    reply = () => response([], { complete: false, generatedAt: Date.now() });
    const c = controller();
    c.start();
    await tick(0);
    expect(calls).toBe(1);
    await tick(MIN_INTERVAL_MS - SEC);
    expect(calls).toBe(1);
    await tick(2 * SEC);
    expect(calls).toBe(2);
    c.stop();
  });

  it("resultado incompleto e vazio não apaga as opções da tela nem do aparelho; completo e vazio, sim", async () => {
    const c = controller();
    c.start();
    await tick(0);
    const good = c.store.get()["descendo"]!;
    expect(good.data!.options.length).toBeGreaterThan(0);
    const saved = readLastResult("descendo");

    reply = () => response([], { complete: false, generatedAt: Date.now() });
    await tick(AUTO_REFRESH_MS + SEC);
    expect(calls).toBe(2);
    const kept = c.store.get()["descendo"]!;
    expect([kept.data, kept.receivedAt, kept.loading]).toEqual([good.data, good.receivedAt, false]);
    expect(kept.failure).toMatchObject({ reason: "busy", message: expect.stringMatching(/não chegaram completos/) });
    expect(readLastResult("descendo")).toEqual(saved);

    reply = () => response([], { complete: true, generatedAt: Date.now() });
    await tick(AUTO_REFRESH_MS + SEC);
    const empty = c.store.get()["descendo"]!;
    expect([empty.data!.options, empty.failure]).toEqual([[], null]);
    expect(readLastResult("descendo")!.data.options).toEqual([]);
    c.stop();
  });

  it("o dado guardado no aparelho também resiste a um resultado incompleto e vazio", async () => {
    saveLastResult("descendo", sampleReal(), SAMPLE_NOW - MIN);
    reply = () => response([], { complete: false, generatedAt: Date.now() });
    const c = controller();
    c.start();
    await tick(0);
    expect(calls).toBe(1);
    expect(c.store.get()["descendo"]).toMatchObject({ receivedAt: SAMPLE_NOW - MIN, fromCache: true });
    expect(readLastResult("descendo")!.savedAt).toBe(SAMPLE_NOW - MIN);
    c.stop();
  });

  it("ocupado: respeita o Retry-After até pelo botão; sozinho, espera um pouco a mais; depois volta ao normal", async () => {
    let busy = true;
    const c = createJourneysController(journeys, {
      fetch: async () => {
        calls++;
        return busy ? { ok: false, reason: "busy", status: 503, retryAfterS: 40 } : { ok: true, data: sampleReal(Date.now()) };
      },
      now: () => Date.now(),
      isVisible: () => true,
      isOnline: () => true,
      random: () => 0.8, // 4 s a mais
    });
    c.start();
    await tick(0);
    await tick(39 * SEC);
    expect([c.refresh(), calls]).toEqual([0, 1]); // os 20 s já passaram, mas o servidor pediu 40
    await tick(4 * SEC);
    expect(calls).toBe(1);
    await tick(2 * SEC);
    expect(calls).toBe(2);
    busy = false;
    await tick(40 * SEC);
    expect([c.refresh(), calls]).toEqual([1, 3]);
    await tick(AUTO_REFRESH_MS + SEC);
    expect(calls).toBe(4);
    c.stop();
  });

  it("o cliente lê o Retry-After do servidor ocupado e ignora valor estranho", async () => {
    const ask = (header: string) =>
      fetchJourney({ to: { lat: 1, lng: 2 } }, { fetchImpl: async () => new Response("{}", { status: 503, headers: { "retry-after": header } }) });
    expect(await ask("10")).toEqual({ ok: false, reason: "busy", status: 503, retryAfterS: 10 });
    for (const odd of ["amanhã", "-5", "0"]) expect(await ask(odd)).toEqual({ ok: false, reason: "busy", status: 503 });
  });

  it("sem rede não chama; quando a rede volta, busca", async () => {
    online = false;
    const c = controller();
    c.start();
    await tick(2 * AUTO_REFRESH_MS);
    expect(calls).toBe(0);
    online = true;
    window.dispatchEvent(new Event("online"));
    await tick(0);
    expect(calls).toBe(1);
    c.stop();
  });

  it("começa pelo último resultado guardado no aparelho", () => {
    saveLastResult("descendo", sampleReal(), SAMPLE_NOW - MIN);
    const c = controller();
    const s = c.store.get()["descendo"]!;
    expect(s.fromCache).toBe(true);
    expect(s.receivedAt).toBe(SAMPLE_NOW - MIN);
    expect(s.data!.options).toHaveLength(4);
  });
});

describe("o cliente da API", () => {
  it("monta o pedido do contrato a partir do trajeto guardado", () => {
    expect(journeyUrl(requestOf(DEV_JOURNEYS[0]!))).toBe(
      "/api/journeys?from=-21.66901207,-43.30947113&fromStops=28325262&to=-21.75901604,-43.34794617&toRadius=400",
    );
    // sem pontos de embarque escolhidos: a coordenada da origem e os 250 m de sempre em volta dela
    expect(journeyUrl(requestOf(DEV_JOURNEYS[1]!))).toBe(
      "/api/journeys?from=-21.75901604,-43.34794617&to=-21.66901207,-43.30947113&fromRadius=250&toRadius=400",
    );
    // com raio guardado, a origem é um lugar: os pontos escolhidos não entram no pedido
    expect(journeyUrl(requestOf({ ...DEV_JOURNEYS[0]!, originRadiusM: 1000 }))).toBe(
      "/api/journeys?from=-21.66901207,-43.30947113&to=-21.75901604,-43.34794617&fromRadius=1000&toRadius=400",
    );
  });

  it("resposta boa", async () => {
    const data = sampleReal();
    const r = await fetchJourney(requestOf(DEV_JOURNEYS[0]!), {
      fetchImpl: (async () => new Response(JSON.stringify(data))) as unknown as typeof fetch,
    });
    expect(r).toEqual({ ok: true, data });
  });

  it("400 traz a mensagem do servidor", async () => {
    const r = await fetchJourney(requestOf(DEV_JOURNEYS[0]!), {
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: "falta o destino" }), { status: 400 })) as unknown as typeof fetch,
    });
    expect(r).toEqual({ ok: false, reason: "request", status: 400, message: "falta o destino" });
  });

  it("erro do servidor e resposta fora do contrato", async () => {
    const bad = (body: string, status: number) =>
      fetchJourney(requestOf(DEV_JOURNEYS[0]!), {
        fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch,
      });
    expect(await bad("quebrou", 502)).toEqual({ ok: false, reason: "server", status: 502 });
    expect(await bad('{"options":"nao"}', 200)).toEqual({ ok: false, reason: "server", status: 200 });
  });

  it("rede caída", async () => {
    const r = await fetchJourney(requestOf(DEV_JOURNEYS[0]!), {
      fetchImpl: (async () => {
        throw new TypeError("failed to fetch");
      }) as unknown as typeof fetch,
    });
    expect(r).toEqual({ ok: false, reason: "network" });
  });

  it("tempo limite", async () => {
    vi.useFakeTimers();
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    const pending = fetchJourney(requestOf(DEV_JOURNEYS[0]!), { fetchImpl: hang, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("guarda e lê o último resultado de cada trajeto", () => {
    expect(readLastResult("descendo")).toBeNull();
    const data = sampleReal();
    saveLastResult("descendo", data, 123);
    expect(readLastResult("descendo")).toEqual({ data, savedAt: 123 });
    expect(readLastResult("voltando")).toBeNull();
    localStorage.setItem("busu:ultimo:voltando", "lixo");
    expect(readLastResult("voltando")).toBeNull();
  });
});
