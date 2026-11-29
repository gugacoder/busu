import { createStore, useStore } from "../lib/store.ts";

/** Há versão nova esperando? O app só avisa; quem troca é a pessoa. */
export const updateStore = createStore<{ available: boolean }>({ available: false });

let applier: (() => void) | null = null;

export function setUpdateApplier(fn: () => void): void {
  applier = fn;
}

export function markUpdateAvailable(): void {
  updateStore.set({ available: true });
}

/** Ativa o service worker novo e recarrega. */
export function applyUpdate(): void {
  applier?.();
}

/** De quanto em quanto tempo o app pergunta se há versão nova (além de ao abrir). */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Pergunta por versão nova de tempos em tempos, e só com a tela visível (aba de fundo não gasta rede).
 * Achar uma versão nova continua sendo só um aviso: quem troca é a pessoa. Devolve como parar.
 */
export function startUpdateChecks(
  check: () => void,
  opts: { everyMs?: number; isVisible?: () => boolean; isOnline?: () => boolean } = {},
): () => void {
  const isVisible = opts.isVisible ?? (() => document.visibilityState !== "hidden");
  const isOnline = opts.isOnline ?? (() => navigator.onLine);
  const id = setInterval(() => {
    if (isVisible() && isOnline()) check();
  }, opts.everyMs ?? UPDATE_CHECK_MS);
  return () => clearInterval(id);
}

export function useUpdateAvailable(): boolean {
  return useStore(updateStore).available;
}
