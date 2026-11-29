// Gera os ícones PROVISÓRIOS (quadrado com as cores do Sóbrio e as letras "JF").
// Sem dependências: desenha as letras como retângulos e grava os PNG com zlib.
// Uso: npm run icons --workspace apps/web   (grava em apps/web/public)
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(out, { recursive: true });

const BG = [0x0b, 0x12, 0x20]; // --text do Sóbrio claro
const FG = [0xf3, 0xf4, 0xf7]; // --bg do Sóbrio claro
const ACCENT = [0x4f, 0xd0, 0x8a]; // --live do Sóbrio escuro

// Coordenadas num quadro de 100x100. Todo o desenho cabe no círculo central de raio 40
// (a zona segura do ícone "maskable").
const RECTS = [
  // J
  { x: 39, y: 30, w: 9, h: 40, c: FG },
  { x: 24, y: 61, w: 24, h: 9, c: FG },
  { x: 24, y: 52, w: 9, h: 18, c: FG },
  // F
  { x: 52, y: 30, w: 9, h: 40, c: FG },
  { x: 52, y: 30, w: 24, h: 9, c: FG },
  { x: 52, y: 46, w: 18, h: 9, c: FG },
  // faixa verde (o "de verdade")
  { x: 30, y: 75, w: 40, h: 4, c: ACCENT },
];

/** Cor do ponto (px, py) no quadro 0..100, ou null se transparente. */
function sample(px, py, rounded) {
  if (rounded) {
    const r = 18;
    const cx = px < r ? r : px > 100 - r ? 100 - r : px;
    const cy = py < r ? r : py > 100 - r ? 100 - r : py;
    if ((px - cx) ** 2 + (py - cy) ** 2 > r * r) return null;
  }
  for (const r of RECTS) {
    if (px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h) return r.c;
  }
  return BG;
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

function png(size, rounded) {
  const SS = 4;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // filtro: nenhum
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(((x + (sx + 0.5) / SS) / size) * 100, ((y + (sy + 0.5) / SS) / size) * 100, rounded);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
        }
      }
      const n = SS * SS;
      raw[o++] = a ? Math.round(r / a) : 0;
      raw[o++] = a ? Math.round(g / a) : 0;
      raw[o++] = a ? Math.round(b / a) : 0;
      raw[o++] = Math.round((a / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Busu">
<rect width="100" height="100" rx="18" fill="${hex(BG)}"/>
${RECTS.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${hex(r.c)}"/>`).join("\n")}
</svg>
`;

writeFileSync(join(out, "favicon.svg"), svg);
writeFileSync(join(out, "icon-192.png"), png(192, true)); // any
writeFileSync(join(out, "icon-512.png"), png(512, true)); // any
writeFileSync(join(out, "icon-maskable-192.png"), png(192, false)); // maskable: sangra até a borda
writeFileSync(join(out, "icon-maskable-512.png"), png(512, false));
writeFileSync(join(out, "apple-touch-icon.png"), png(180, false)); // opaco, quadrado
console.log("ícones provisórios gravados em", out);
