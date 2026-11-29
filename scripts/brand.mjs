#!/usr/bin/env node
// Gera, a partir de brand/busu, tudo o que o app serve de marca: logos, favicon, ícones do PWA
// e as imagens de abertura do iPhone. Uso: npm run brand
//
// A fonte é só brand/busu. A saída (apps/web/public) é gerada e fica guardada no repositório:
// ninguém a edita à mão. Quem desenha é derive-brand.mjs; este arquivo só diz as cores, a lista
// de aparelhos e reescreve, em apps/web/index.html, o bloco entre <!-- splash:início --> e
// <!-- splash:fim -->.
//
// Precisa de Node 22+ e de um Edge ou Chrome instalado (ou BROWSER_PATH apontando para um).
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const BRAND = join(root, "brand", "busu");
const OUT = join(root, "apps", "web", "public");
const INDEX = join(root, "apps", "web", "index.html");

// Fundo das imagens de abertura claras: o --bg do tema claro (apps/web/src/styles/tokens.css), que é
// também o background_color do manifesto e o fundo do light/creative.svg. Os três andam juntos.
const PAGE_BG = "#f3f4f7";
// Fundo das imagens de abertura escuras: o --bg do tema escuro, no mesmo tokens.css.
const PAGE_BG_DARK = "#0e1218";
// Fundo do ícone maskable e do apple-touch: a cor de fundo do próprio icon.svg, para ir até a borda.
const ICON_BG = "#012d44";

// iPhones, em pontos CSS (em pé) e densidade. Cada um gera, em pé e deitado, uma imagem clara
// (fonte brand/busu/light) e uma escura (fonte brand/busu/dark): o iPhone escolhe pela media query.
const DEVICES = [
  { w: 440, h: 956, r: 3, name: "iPhone 17 Pro Max, 16 Pro Max" },
  { w: 430, h: 932, r: 3, name: "iPhone 16 Plus, 15 Plus, 15 Pro Max, 14 Pro Max" },
  { w: 420, h: 912, r: 3, name: "iPhone Air" },
  { w: 402, h: 874, r: 3, name: "iPhone 17, 17 Pro, 16 Pro" },
  { w: 393, h: 852, r: 3, name: "iPhone 16, 15, 15 Pro, 14 Pro" },
  { w: 428, h: 926, r: 3, name: "iPhone 14 Plus, 13 Pro Max, 12 Pro Max" },
  { w: 390, h: 844, r: 3, name: "iPhone 16e, 14, 13, 13 Pro, 12, 12 Pro" },
  { w: 375, h: 812, r: 3, name: "iPhone 13 mini, 12 mini, 11 Pro, XS, X" },
  { w: 414, h: 896, r: 3, name: "iPhone 11 Pro Max, XS Max" },
  { w: 414, h: 896, r: 2, name: "iPhone 11, XR" },
  { w: 414, h: 736, r: 3, name: "iPhone 8 Plus" },
  { w: 375, h: 667, r: 2, name: "iPhone SE (2ª e 3ª), 8" },
  { w: 320, h: 568, r: 2, name: "iPhone SE (1ª)" },
];

const THEMES = ["light", "dark"];
const sizes = DEVICES.flatMap((d) => {
  const pw = d.w * d.r;
  const ph = d.h * d.r;
  return [
    { ...d, size: `${pw}x${ph}`, orientation: "portrait" },
    { ...d, size: `${ph}x${pw}`, orientation: "landscape" },
  ];
});
const targets = sizes.flatMap((s) => THEMES.map((theme) => ({ ...s, theme, file: `splash-${theme}-${s.size}.png` })));

const run = spawnSync(
  process.execPath,
  [join(here, "derive-brand.mjs"), BRAND, OUT, "--bg", PAGE_BG, "--bg-dark", PAGE_BG_DARK, "--icon-bg", ICON_BG, "--splash", sizes.map((s) => s.size).join(",")],
  { stdio: "inherit" },
);
if (run.status !== 0) process.exit(run.status ?? 1);

// Não deixa sobrar a imagem de abertura de um aparelho que saiu da lista, nem as de nome antigo,
// sem tema (só splash-*.png gerados).
const wanted = new Set(targets.map((t) => t.file));
for (const f of readdirSync(join(OUT, "splash"))) {
  if (/^splash-.*\.png$/.test(f) && !wanted.has(f)) {
    rmSync(join(OUT, "splash", f));
    console.log(`removida  splash/${f} (fora da lista)`);
  }
}

const links = targets.map(
  (t) =>
    `    <link rel="apple-touch-startup-image" href="/splash/${t.file}" media="(device-width: ${t.w}px) and (device-height: ${t.h}px) and (-webkit-device-pixel-ratio: ${t.r}) and (orientation: ${t.orientation}) and (prefers-color-scheme: ${t.theme})" /> <!-- ${t.name}, ${t.theme === "dark" ? "escuro" : "claro"} -->`,
);
const html = readFileSync(INDEX, "utf8");
const block = /(<!-- splash:início -->)[\s\S]*?(\n[ \t]*<!-- splash:fim -->)/;
if (!block.test(html)) {
  console.error("apps/web/index.html: não achei as marcas <!-- splash:início --> e <!-- splash:fim -->");
  process.exit(1);
}
writeFileSync(INDEX, html.replace(block, (_m, a, b) => `${a}\n${links.join("\n")}${b}`));
console.log(`\nindex.html: ${links.length} linhas apple-touch-startup-image`);
