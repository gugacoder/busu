import { useCallback } from "preact/hooks";
import { touchLocal } from "../lib/local-changes.ts";
import { createStore, useStore } from "../lib/store.ts";

export type ThemeChoice = "light" | "auto" | "dark";

/** A mesma chave que o script de index.html lê antes da primeira pintura. */
export const THEME_KEY = "busu:tema";

export const THEME_CHOICES: readonly ThemeChoice[] = ["light", "auto", "dark"];

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === "light" || v === "auto" || v === "dark";
}

/** Lê a escolha guardada no aparelho. Sem nada guardado (ou sem storage), vale "auto". */
export function readTheme(storage?: Pick<Storage, "getItem">): ThemeChoice {
  try {
    const s = storage ?? localStorage;
    const v = s.getItem(THEME_KEY);
    return isThemeChoice(v) ? v : "auto";
  } catch {
    return "auto";
  }
}

export function saveTheme(choice: ThemeChoice, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStorage).setItem(THEME_KEY, choice);
  } catch {
    // modo privado ou storage bloqueado: o tema vale só nesta sessão
  }
}

const THEME_COLORS = { light: "#f3f4f7", dark: "#0e1218" } as const; // --bg de cada tema

/**
 * Aplica a escolha no <html>. "auto" não fixa nada: o CSS segue o prefers-color-scheme.
 * Também acerta a cor da barra do navegador (meta theme-color).
 */
export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement): void {
  if (choice === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);

  const metas = root.ownerDocument.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((m) => {
    const own = m.hasAttribute("data-auto-dark") ? "dark" : "light";
    if (!m.dataset["autoMedia"]) m.dataset["autoMedia"] = m.getAttribute("media") ?? "";
    if (choice === "auto") {
      m.content = THEME_COLORS[own];
      m.setAttribute("media", m.dataset["autoMedia"]);
    } else {
      m.content = THEME_COLORS[choice];
      m.removeAttribute("media");
    }
  });
}

export const themeStore = createStore<ThemeChoice>("auto");

/** Lê o que está guardado e aplica; chamar uma vez na partida do app. */
export function initTheme(): ThemeChoice {
  const choice = readTheme();
  themeStore.set(choice);
  applyTheme(choice);
  return choice;
}

export function setTheme(choice: ThemeChoice): void {
  applyRemoteTheme(choice);
  touchLocal();
}

/** Guarda e aplica o tema que veio da conta (sem avisar a sincronização: ela é quem chama). */
export function applyRemoteTheme(choice: ThemeChoice): void {
  saveTheme(choice);
  applyTheme(choice);
  themeStore.set(choice);
}

/** A pessoa já escolheu um tema neste aparelho? (sem nada guardado, o "auto" é só o padrão) */
export function hasStoredTheme(): boolean {
  try {
    return isThemeChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return false;
  }
}

export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const choice = useStore(themeStore);
  const set = useCallback((c: ThemeChoice) => setTheme(c), []);
  return [choice, set];
}
