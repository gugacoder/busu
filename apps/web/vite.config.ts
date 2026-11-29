import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };

// Cores do manifesto: o manifesto não tem versão escura, então usa o fundo do tema claro.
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
        includeAssets: ["favicon.svg", "apple-touch-icon.png"],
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
        },
        workbox: {
          // Guarda o esqueleto do app (HTML, JS, CSS, ícones). Dados da API ficam de fora neste passo.
          globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"],
          // as imagens de abertura do iPhone só servem na hora de instalar: não entram no cache do app
          globIgnores: ["splash/**"],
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
