// Gera as imagens de abertura do iPhone (apple-touch-startup-image), PROVISÓRIAS:
// o fundo do Sóbrio e o "JF" dos ícones no centro, uma por tamanho de aparelho e por tema.
// Sem elas o app instalado no iPhone abre com uma tela branca. (No Android o sistema monta a
// abertura sozinho, a partir do manifesto.)
// Sem dependências. Uso: npm run splash --workspace apps/web
//   grava os PNG em apps/web/public/splash e reescreve, em index.html, o bloco entre as marcas
//   <!-- splash:início --> e <!-- splash:fim -->.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "splash");
mkdirSync(out, { recursive: true });

// Retrato, em pontos CSS e densidade. Cobre os iPhones de 2017 em diante.
const DEVICES = [
  { w: 440, h: 956, r: 3, name: "16 Pro Max" },
  { w: 430, h: 932, r: 3, name: "16 Plus, 15 Plus, 15 Pro Max, 14 Pro Max" },
  { w: 402, h: 874, r: 3, name: "16 Pro" },
  { w: 393, h: 852, r: 3, name: "16, 15, 15 Pro, 14 Pro" },
  { w: 428, h: 926, r: 3, name: "14 Plus, 13 Pro Max, 12 Pro Max" },
  { w: 390, h: 844, r: 3, name: "14, 13, 13 Pro, 12, 12 Pro" },
  { w: 375, h: 812, r: 3, name: "13 mini, 12 mini, 11 Pro, XS, X" },
  { w: 414, h: 896, r: 3, name: "11 Pro Max, XS Max" },
  { w: 414, h: 896, r: 2, name: "11, XR" },
  { w: 375, h: 667, r: 2, name: "SE (2ª e 3ª), 8" },
];

// As cores são os tokens do Sóbrio (src/styles/tokens.css).
const THEMES = {
  light: { page: [0xf3, 0xf4, 0xf7], tile: [0x0b, 0x12, 0x20], ink: [0xf3, 0xf4, 0xf7], accent: [0x4f, 0xd0, 0x8a] },
  dark: { page: [0x0e, 0x12, 0x18], tile: [0x1a, 0x20, 0x2b], ink: [0xf4, 0xf6, 0xfa], accent: [0x4f, 0xd0, 0x8a] },
};

// O mesmo desenho de scripts/make-icons.mjs, num quadro de 100x100.
const RECTS = (t) => [
  { x: 39, y: 30, w: 9, h: 40, c: t.ink },
  { x: 24, y: 61, w: 24, h: 9, c: t.ink },
  { x: 24, y: 52, w: 9, h: 18, c: t.ink },
  { x: 52, y: 30, w: 9, h: 40, c: t.ink },
  { x: 52, y: 30, w: 24, h: 9, c: t.ink },
  { x: 52, y: 46, w: 18, h: 9, c: t.ink },
  { x: 30, y: 75, w: 40, h: 4, c: t.accent },
];

/** Cor do ponto (px, py) do quadro 0..100 do ladrilho; fora do canto arredondado, a cor da página. */
function sample(px, py, t, rects) {
  const r = 18;
  const cx = px < r ? r : px > 100 - r ? 100 - r : px;
  const cy = py < r ? r : py > 100 - r ? 100 - r : py;
  if ((px - cx) ** 2 + (py - cy) ** 2 > r * r) return t.page;
  for (const q of rects) if (px >= q.x && px < q.x + q.w && py >= q.y && py < q.y + q.h) return q.c;
  return t.tile;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** PNG opaco (RGB): a página lisa e o ladrilho "JF" no centro, com 28% da largura. */
function png(width, height, t) {
  const rects = RECTS(t);
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  const plain = Buffer.alloc(stride);
  for (let x = 0; x < width; x++) plain.set(t.page, 1 + x * 3);
  const size = Math.round(width * 0.28);
  const x0 = Math.round((width - size) / 2);
  const y0 = Math.round((height - size) / 2);
  const SS = 3;
  for (let y = 0; y < height; y++) {
    plain.copy(raw, y * stride);
    if (y < y0 || y >= y0 + size) continue;
    for (let x = x0; x < x0 + size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(((x - x0 + (sx + 0.5) / SS) / size) * 100, ((y - y0 + (sy + 0.5) / SS) / size) * 100, t, rects);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const o = y * stride + 1 + x * 3;
      raw[o] = Math.round(r / (SS * SS));
      raw[o + 1] = Math.round(g / (SS * SS));
      raw[o + 2] = Math.round(b / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 2; // RGB, sem transparência (o iPhone troca transparência por preto)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const links = [];
let bytes = 0;
for (const d of DEVICES) {
  for (const theme of ["light", "dark"]) {
    const file = `splash-${d.w * d.r}x${d.h * d.r}-${theme}.png`;
    const data = png(d.w * d.r, d.h * d.r, THEMES[theme]);
    writeFileSync(join(out, file), data);
    bytes += data.length;
    links.push(
      `    <link rel="apple-touch-startup-image" href="/splash/${file}" media="(device-width: ${d.w}px) and (device-height: ${d.h}px) and (-webkit-device-pixel-ratio: ${d.r}) and (orientation: portrait) and (prefers-color-scheme: ${theme})" /> <!-- iPhone ${d.name} -->`,
    );
  }
}

const START = "<!-- splash:início -->";
const END = "<!-- splash:fim -->";
const indexPath = join(root, "index.html");
const html = readFileSync(indexPath, "utf8");
const i = html.indexOf(START);
const j = html.indexOf(END);
if (i < 0 || j < 0) throw new Error(`index.html precisa das marcas ${START} e ${END}`);
writeFileSync(indexPath, html.slice(0, i + START.length) + "\n" + links.join("\n") + "\n    " + html.slice(j));
console.log(`${links.length} imagens de abertura em ${out} (${Math.round(bytes / 1024)} KiB no total); index.html atualizado`);
