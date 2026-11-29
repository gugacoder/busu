import { registerSW } from "virtual:pwa-register";
import { markUpdateAvailable, setUpdateApplier, startUpdateChecks } from "./update.ts";

/** Registra o service worker (só no build). Versão nova: avisa e espera; nunca troca a tela sozinho. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  const updateSW = registerSW({
    onNeedRefresh: markUpdateAvailable,
    // além de ao abrir: de hora em hora, com a tela visível (quem deixa o app aberto por dias também é avisado)
    onRegisteredSW(_url, registration) {
      if (registration) startUpdateChecks(() => void registration.update());
    },
  });
  setUpdateApplier(() => {
    void updateSW(true);
  });
}
