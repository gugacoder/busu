// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Tokens = Record<string, string>;

function declarations(body: string): Tokens {
  const out: Tokens = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

/** Corpo do bloco cujo seletor casa com a expressão `selector` (sem aninhamento). */
function block(source: string, selector: RegExp): Tokens {
  const m = new RegExp(String.raw`(?:^|\})\s*${selector.source}\s*\{([^{}]*)\}`).exec(source);
  if (!m) throw new Error(`bloco não encontrado: ${selector.source}`);
  return declarations(m[1]!);
}

const media = /@media \(prefers-color-scheme: dark\)\s*\{([\s\S]*?\})\s*\}/.exec(css)![1]!;
const outside = css.replace(/@media[\s\S]*?\}\s*\}/g, "");

const light = block(outside, /:root,\s*\[data-theme="light"\]/);
const dark = block(outside, /\[data-theme="dark"\]/);
const auto = block(media, /:root:not\(\[data-theme="light"\]\)/);

function lum(hex: string): number {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** [texto, fundo, mínimo, o que é] */
const PAIRS: readonly [string, string, number, string][] = [
  // texto principal e número grande: 7:1
  ["--text", "--bg", 7, "texto principal sobre o fundo"],
  ["--text", "--surface", 7, "texto principal sobre a superfície"],
  ["--live-text", "--live-bg", 7, "texto e número grande na linha de ônibus de verdade"],
  ["--text", "--warn-bg", 7, "texto da faixa de aviso e da linha de dado antigo"],
  ["--text", "--err-bg", 7, "texto da faixa de erro"],
  ["--chip-fg", "--chip-bg", 7, "número da linha"],
  ["--bg", "--text", 7, "item marcado do seletor (texto sobre o preenchimento)"],
  // texto secundário e selos: 4,5:1
  ["--text2", "--bg", 4.5, "texto secundário sobre o fundo"],
  ["--text2", "--surface", 4.5, "texto secundário sobre a superfície"],
  ["--live-text2", "--live-bg", 4.5, "texto secundário na linha de ônibus de verdade"],
  ["--on-live", "--live", 4.5, "selo de verdade"],
  ["--tab", "--surface", 4.5, "selo só tabela"],
  ["--on-action", "--action", 4.5, "botão principal"],
  ["--action", "--bg", 4.5, "ação (link, item da barra) sobre o fundo"],
  ["--action", "--surface", 4.5, "ação sobre a superfície"],
  ["--warn", "--warn-bg", 4.5, "borda e marca de aviso"],
  ["--err", "--err-bg", 4.5, "marca de erro"],
  // marcas que não são texto: 3:1
  ["--action", "--bg", 3, "anel de foco e borda sobre o fundo"],
  ["--action", "--surface", 3, "anel de foco e borda sobre a superfície"],
  ["--action", "--live-bg", 3, "anel de foco junto do ônibus de verdade"],
  ["--action", "--warn-bg", 3, "anel de foco na faixa de aviso"],
  ["--action", "--err-bg", 3, "anel de foco na faixa de erro"],
  ["--info-line", "--bg", 3, "borda da faixa informativa, por fora"],
  ["--info-line", "--surface", 3, "borda da faixa informativa, por dentro"],
  ["--live", "--surface", 3, "borda do ônibus de verdade"],
  ["--tab", "--bg", 3, "borda tracejada da tabela"],
];

describe.each([
  ["claro", light],
  ["escuro", dark],
] as const)("contraste dos tokens, tema %s", (_name, t) => {
  it.each(PAIRS)("%s sobre %s chega a %s:1 (%s)", (fg, bg, min) => {
    const ratio = contrast(t[fg]!, t[bg]!);
    expect(ratio, `${fg} ${t[fg]} sobre ${bg} ${t[bg]} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
  });
});

describe("marcas sobre o mapa, que é sempre claro", () => {
  const fixed = block(outside, /:root/);
  it("o marinho contrasta com o miolo laranja do pino e com as caixas brancas do Leaflet", () => {
    expect(contrast(fixed["--accent"]!, light["--action"]!)).toBeGreaterThanOrEqual(3);
    expect(contrast(light["--action"]!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("os três blocos de cor", () => {
  it("claro e escuro têm os mesmos nomes de token do visual.html", () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
    for (const k of ["--bg", "--surface", "--text", "--text2", "--action", "--live", "--tab", "--warn-bg", "--err-bg", "--chip-bg"]) {
      expect(light).toHaveProperty(k);
    }
  });

  it("o escuro automático (media query) é idêntico ao escuro escolhido à mão", () => {
    expect(auto).toEqual(dark);
  });
});
