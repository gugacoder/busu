import { act, fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/app.tsx";
import { navigate, normalizePath } from "../src/router/router.tsx";
import { tierOf } from "../src/tier/tier.ts";
import { markUpdateAvailable, startUpdateChecks, UPDATE_CHECK_MS, updateStore } from "../src/pwa/update.ts";

const nav = () => screen.getByRole("navigation", { name: "Principal" });
const current = () => Array.from(nav().querySelectorAll('[aria-current="page"]')).map((a) => a.textContent);

describe("barra de baixo", () => {
  it("tem os três itens, com rótulo, na ordem do desenho", () => {
    navigate("/", { replace: true });
    render(<App />);
    const items = Array.from(nav().querySelectorAll("a"));
    expect(items.map((a) => a.textContent)).toEqual(["Meus trajetos", "Novo trajeto", "Explorar"]);
    expect(items.map((a) => a.getAttribute("href"))).toEqual(["/", "/novo", "/explorar"]);
  });

  it("marca a rota atual e acompanha a navegação", () => {
    navigate("/", { replace: true });
    render(<App />);
    expect(current()).toEqual(["Meus trajetos"]);

    fireEvent.click(screen.getByRole("link", { name: "Explorar" }));
    expect(window.location.pathname).toBe("/explorar");
    expect(current()).toEqual(["Explorar"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Explorar");

    fireEvent.click(screen.getByRole("link", { name: "Novo trajeto" }));
    expect(current()).toEqual(["Novo trajeto"]);
  });

  it("Ajustes não é item da barra: fica no topo de Meus trajetos", () => {
    navigate("/", { replace: true });
    render(<App />);
    expect(nav().textContent).not.toMatch(/Ajustes/);
    const link = screen.getByRole("link", { name: /Ajustes/ });
    expect(link.getAttribute("href")).toBe("/ajustes");
    fireEvent.click(link);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ajustes");
    expect(current()).toEqual([]);
  });

  it("o botão voltar do navegador (popstate) troca de tela", () => {
    navigate("/", { replace: true });
    render(<App />);
    fireEvent.click(screen.getByRole("link", { name: "Explorar" }));
    act(() => {
      window.history.replaceState(null, "", "/novo");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(current()).toEqual(["Novo trajeto"]);
  });
});

describe("rota na URL", () => {
  it("recarregar mantém o lugar: o estado inicial vem da URL", async () => {
    window.history.replaceState(null, "", "/explorar");
    // uma página nova: os módulos nascem de novo, como num recarregamento
    vi.resetModules();
    const { render: renderFresh, h } = await import("preact");
    const { App: FreshApp } = await import("../src/app.tsx");
    renderFresh(h(FreshApp, null), document.body.appendChild(document.createElement("div")));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Explorar");
    expect(current()).toEqual(["Explorar"]);
  });

  it("endereço desconhecido mostra uma tela honesta, não uma tela em branco", () => {
    navigate("/nao-existe", { replace: true });
    render(<App />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Tela não encontrada");
  });

  it("normaliza barra final, query e hash", () => {
    expect(normalizePath("/novo/")).toBe("/novo");
    expect(normalizePath("/explorar?x=1#y")).toBe("/explorar");
    expect(normalizePath("")).toBe("/");
  });

  it("nenhuma das três telas da barra está mais em construção", () => {
    for (const path of ["/", "/novo", "/explorar"]) {
      navigate(path, { replace: true });
      const { unmount } = render(<App />);
      expect(screen.queryByText("Em construção")).toBeNull();
      unmount();
    }
  });
});

describe("avisos", () => {
  it("mostra a faixa de sem rede quando a rede cai e some quando volta", () => {
    navigate("/", { replace: true });
    render(<App />);
    expect(screen.queryByText(/Sem rede/)).toBeNull();

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText(/Sem rede/)).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByText(/Sem rede/)).toBeNull();
  });

  it("versão nova aparece como aviso com botão, sem trocar a tela sozinho", () => {
    navigate("/novo", { replace: true });
    render(<App />);
    act(() => markUpdateAvailable());
    expect(screen.getByText(/Versão nova/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Atualizar agora" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Novo trajeto");
    act(() => updateStore.set({ available: false }));
  });
});

describe("versão nova: verificar de hora em hora", () => {
  it("pergunta a cada hora, e só com a tela visível e com rede", () => {
    vi.useFakeTimers();
    let visible = true;
    let online = true;
    const check = vi.fn();
    const stop = startUpdateChecks(check, { isVisible: () => visible, isOnline: () => online });
    vi.advanceTimersByTime(UPDATE_CHECK_MS - 1000);
    expect(check).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(check).toHaveBeenCalledTimes(1);

    visible = false; // aba de fundo: não gasta rede
    vi.advanceTimersByTime(3 * UPDATE_CHECK_MS);
    expect(check).toHaveBeenCalledTimes(1);
    visible = true;
    online = false;
    vi.advanceTimersByTime(UPDATE_CHECK_MS);
    expect(check).toHaveBeenCalledTimes(1);
    online = true;
    vi.advanceTimersByTime(UPDATE_CHECK_MS);
    expect(check).toHaveBeenCalledTimes(2);

    stop();
    vi.advanceTimersByTime(5 * UPDATE_CHECK_MS);
    expect(check).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("achar versão nova continua sendo só um aviso", () => {
    expect(UPDATE_CHECK_MS).toBe(60 * 60 * 1000);
    navigate("/", { replace: true });
    render(<App />);
    act(() => markUpdateAvailable());
    expect(screen.getByRole("button", { name: "Atualizar agora" })).toBeTruthy();
    act(() => updateStore.set({ available: false }));
  });
});

describe("régua de tier", () => {
  it.each([
    [360, "mobile"],
    [767, "mobile"],
    [768, "tablet"],
    [1279, "tablet"],
    [1280, "desktop"],
    [1920, "desktop"],
    [2559, "desktop"],
    [2560, "wide"],
    [3840, "wide"],
  ] as const)("%i px é %s", (w, tier) => {
    expect(tierOf(w)).toBe(tier);
  });
});
