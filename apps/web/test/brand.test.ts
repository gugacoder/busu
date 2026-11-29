import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
  A marca ligada ao app: tudo o que index.html e o manifesto pedem existe em public (gerado por
  `npm run brand`), e a cor de cada abertura é o fundo do seu tema.
*/
const web = join(import.meta.dirname, "..");
const pub = join(web, "public");
const html = readFileSync(join(web, "index.html"), "utf8");
const vite = readFileSync(join(web, "vite.config.ts"), "utf8");
const tokens = readFileSync(join(web, "src", "styles", "tokens.css"), "utf8");
const brandScript = readFileSync(join(web, "..", "..", "scripts", "brand.mjs"), "utf8");

const first = (re: RegExp, text: string): string => re.exec(text)?.[1] ?? "";
const lightBg = first(/--bg:\s*(#[0-9a-f]{6})/i, tokens);
const darkBg = first(/\[data-theme="dark"\]\s*\{[^}]*?--bg:\s*(#[0-9a-f]{6})/i, tokens);

describe("marca no PWA", () => {
  it("todo arquivo local citado em index.html existe em public", () => {
    const refs = Array.from(html.matchAll(/<link[^>]+href="(\/[^"]+)"/g), (m) => m[1] ?? "");
    expect(refs.length).toBeGreaterThan(4);
    for (const r of refs) expect(existsSync(join(pub, r)), r).toBe(true);
  });

  it("favicon em SVG com PNG de reserva, mask-icon e apple-touch-icon", () => {
    expect(html).toMatch(/rel="icon" href="\/favicon\.svg"/);
    expect(html).toMatch(/rel="icon" href="\/favicon-32\.png"/);
    expect(html).toMatch(/rel="mask-icon" href="\/mask-icon\.svg"/);
    expect(html).toMatch(/rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  });

  it("cada imagem de abertura tem a sua linha, com media query própria, e não sobra arquivo", () => {
    const links = Array.from(
      html.matchAll(/rel="apple-touch-startup-image" href="\/splash\/([^"]+)" media="([^"]+)"/g),
      (m) => ({ file: m[1] ?? "", media: m[2] ?? "" }),
    );
    expect(links.map((l) => l.file).sort()).toEqual(readdirSync(join(pub, "splash")).sort());
    expect(new Set(links.map((l) => l.media)).size).toBe(links.length);
    for (const l of links) {
      const size = /^splash-(light|dark)-(\d+)x(\d+)\.png$/.exec(l.file);
      expect(size, l.file).not.toBeNull();
      const landscape = Number(size?.[2]) > Number(size?.[3]);
      expect(l.media, l.file).toContain(`orientation: ${landscape ? "landscape" : "portrait"}`);
      expect(l.media, l.file).toContain(`(prefers-color-scheme: ${size?.[1]})`);
      expect(l.media, l.file).toMatch(/device-width: \d+px\) and \(device-height: \d+px\) and \(-webkit-device-pixel-ratio: [23]\)/);
    }
    // cada aparelho e orientação tem o par: a mesma media, trocando só o tema
    const twin = (m: string) => m.replace("scheme: light", "scheme: dark");
    const light = links.filter((l) => l.file.startsWith("splash-light-"));
    const dark = links.filter((l) => l.file.startsWith("splash-dark-"));
    expect(light.length).toBeGreaterThan(0);
    expect(dark.map((l) => l.media).sort()).toEqual(light.map((l) => twin(l.media)).sort());
    expect(dark.map((l) => l.file).sort()).toEqual(light.map((l) => l.file.replace("-light-", "-dark-")).sort());
  });

  it("fundo da abertura escura = fundo do tema escuro", () => {
    expect(darkBg).toMatch(/^#[0-9a-f]{6}$/i);
    expect(darkBg).not.toBe(lightBg);
    expect(first(/const PAGE_BG_DARK = "(#[0-9a-f]{6})"/, brandScript)).toBe(darkBg);
    expect(html).toContain(`<meta name="theme-color" content="${darkBg}" media="(prefers-color-scheme: dark)"`);
  });

  it("manifesto: any e maskable em arquivos separados, e todos existem", () => {
    const icons = Array.from(vite.matchAll(/src: "(\/[^"]+\.png)",[^}]*purpose: "(any|maskable)"/g), (m) => ({
      src: m[1] ?? "",
      purpose: m[2],
    }));
    expect(icons.filter((i) => i.purpose === "any").map((i) => i.src)).toEqual(["/icon-192.png", "/icon-512.png"]);
    expect(icons.filter((i) => i.purpose === "maskable").map((i) => i.src)).toEqual([
      "/icon-maskable-192.png",
      "/icon-maskable-512.png",
    ]);
    expect(vite).not.toMatch(/any maskable/);
    for (const i of icons) expect(existsSync(join(pub, i.src)), i.src).toBe(true);
    const shots = Array.from(vite.matchAll(/src: "(\/screenshots\/[^"]+)"/g), (m) => m[1] ?? "");
    expect(shots.length).toBe(2);
    for (const s of shots) expect(existsSync(join(pub, s)), s).toBe(true);
  });

  it("fundo do manifesto = fundo da abertura = fundo da primeira tela (tema claro)", () => {
    expect(lightBg).toMatch(/^#[0-9a-f]{6}$/i);
    expect(first(/const THEME_COLOR = "(#[0-9a-f]{6})"/, vite)).toBe(lightBg);
    expect(first(/const PAGE_BG = "(#[0-9a-f]{6})"/, brandScript)).toBe(lightBg);
    expect(html).toContain(`<meta name="theme-color" content="${lightBg}" media="(prefers-color-scheme: light)"`);
  });

  it("o app lê só a saída em public, nunca a pasta-fonte da marca", () => {
    const shell = readFileSync(join(web, "src", "shell", "Shell.tsx"), "utf8");
    expect(shell).toContain('src="/logo-h-light.svg"');
    expect(shell).toContain('src="/logo-h-dark.svg"');
    expect(existsSync(join(pub, "logo-h-light.svg"))).toBe(true);
    expect(existsSync(join(pub, "logo-h-dark.svg"))).toBe(true);
  });
});
