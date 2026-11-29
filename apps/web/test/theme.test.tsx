import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { SettingsPage } from "../src/pages/pages.tsx";
import { THEME_KEY, applyTheme, initTheme, readTheme, setTheme, themeStore } from "../src/theme/theme.ts";

const root = () => document.documentElement;

describe("tema", () => {
  it("sem nada guardado, o padrão é automático e não fixa data-theme", () => {
    expect(readTheme()).toBe("auto");
    initTheme();
    expect(themeStore.get()).toBe("auto");
    expect(root().hasAttribute("data-theme")).toBe(false);
  });

  it("o tema guardado é aplicado na partida", () => {
    localStorage.setItem(THEME_KEY, "dark");
    expect(initTheme()).toBe("dark");
    expect(root().getAttribute("data-theme")).toBe("dark");

    localStorage.setItem(THEME_KEY, "light");
    initTheme();
    expect(root().getAttribute("data-theme")).toBe("light");
  });

  it("valor guardado inválido volta para automático", () => {
    localStorage.setItem(THEME_KEY, "roxo");
    expect(readTheme()).toBe("auto");
    initTheme();
    expect(root().hasAttribute("data-theme")).toBe(false);
  });

  it("automático tira o data-theme que estava fixo (segue o sistema por media query)", () => {
    applyTheme("dark");
    expect(root().getAttribute("data-theme")).toBe("dark");
    applyTheme("auto");
    expect(root().hasAttribute("data-theme")).toBe(false);
  });

  it("trocar o tema persiste no aparelho e aplica na hora", () => {
    setTheme("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(root().getAttribute("data-theme")).toBe("dark");

    setTheme("auto");
    expect(localStorage.getItem(THEME_KEY)).toBe("auto");
    expect(root().hasAttribute("data-theme")).toBe(false);
  });
});

describe("Ajustes: o seletor de tema", () => {
  it("mostra as três opções, claro, automático e escuro, com o automático marcado por padrão", () => {
    initTheme();
    render(<SettingsPage />);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent?.replace(/segue o celular/, ""))).toEqual(["Claro", "Automático", "Escuro"]);
    expect(screen.getByRole("radio", { name: /Automático/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("tocar em Escuro aplica, marca e guarda; tocar em Claro troca; Automático solta o atributo", () => {
    initTheme();
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("radio", { name: "Escuro" }));
    expect(root().getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(screen.getByRole("radio", { name: "Escuro" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Claro" }));
    expect(root().getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");

    fireEvent.click(screen.getByRole("radio", { name: /Automático/ }));
    expect(root().hasAttribute("data-theme")).toBe(false);
    expect(localStorage.getItem(THEME_KEY)).toBe("auto");
  });

  it("mostra a versão do app", () => {
    render(<SettingsPage />);
    expect(screen.getByText(__APP_VERSION__)).toBeTruthy();
  });
});
