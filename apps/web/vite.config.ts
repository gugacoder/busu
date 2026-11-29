import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };

// Cores do manifesto: o manifesto não tem versão escura, então usa o fundo do tema claro (--bg).
// É a mesma cor do fundo das imagens de abertura (PAGE_BG em scripts/brand.mjs) e da primeira tela:
// abertura do sistema, splash e app não piscam entre si.
const THEME_COLOR = "#f3f4f7";

const inTest = Boolean(process.env["VITEST"]);

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    preact(),
    // O service worker não entra nos testes.
    !inTest &&
      VitePWA({
        // "prompt": a versão nova espera; o app avisa e a pessoa decide quando trocar.
        registerType: "prompt",
        injectRegister: false,
        // os arquivos de public já entram no cache pelo globPatterns abaixo
        includeAssets: [],
        manifest: {
          id: "/",
          name: "Busu",
          short_name: "Busu",
          description: "Busu: ônibus de Juiz de Fora. Quando passa o ônibus que me leva de um lugar a outro em Juiz de Fora, e se posso confiar.",
          lang: "pt-BR",
          dir: "ltr",
          start_url: "/",
          scope: "/",
          display: "standalone",
          orientation: "portrait",
          theme_color: THEME_COLOR,
          background_color: THEME_COLOR,
          icons: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
            { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
          // capturas do app de verdade, para o convite de instalação (npm run screenshots)
          screenshots: [
            { src: "/screenshots/narrow.png", sizes: "1170x2532", type: "image/png", form_factor: "narrow", label: "Explorar: os ônibus que levam de um lugar a outro" },
            { src: "/screenshots/wide.png", sizes: "1920x1080", type: "image/png", form_factor: "wide", label: "Explorar, em tela larga" },
          ],
        },
        workbox: {
          // Guarda só o esqueleto do app (HTML, JS, CSS, ícones). Nada de /api/* entra no cache do service
          // worker: não há runtimeCaching, e as respostas autenticadas (inclusive /api/auth/*) saem do
          // servidor com "Cache-Control: no-store". Não acrescente cache de /api aqui.
          globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"],
          // Fora do cache do app: as imagens de abertura do iPhone (26 arquivos, perto de 1 MB; cada aparelho
          // usa uma só, e o iOS a guarda ao instalar) e as capturas do convite de instalação.
          globIgnores: ["splash/**", "screenshots/**"],
          navigateFallback: "/index.html",
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
        },
      }),
  ].filter(Boolean),
  server: {
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "happy-dom",
    setupFiles: ["test/setup.ts"],
  },
});
