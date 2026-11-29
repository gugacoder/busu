#!/usr/bin/env node
// Derives every app image from a brand folder. Never redraws: copies, scales, centers.
//
//   node derive-brand.mjs <BRAND_DIR> <OUT_DIR> [--bg #rrggbb] [--bg-dark #rrggbb] [--icon-bg #rrggbb] [--splash 1170x2532,...]
//
// BRAND_DIR: <brand>/{light,dark}/{logo,logo-h,logo-v}.svg (+ optional icon, favicon, mask, creative)
// OUT_DIR:   where the app serves static files (e.g. apps/web/public)
// --bg:      opaque background of the light splash images (the app's light page background)
// --bg-dark: opaque background of the dark splash images (the app's dark page background); default #000000
// --icon-bg: opaque background of maskable and apple-touch icons; default = --bg. When icon.svg has its
//            own solid background, pass that same color so the icon reaches the edge.
// --splash:  comma-separated WIDTHxHEIGHT list of iPhone startup images to render into OUT_DIR/splash,
//            one per theme: splash-light-WxH.png (from light/, on --bg) and splash-dark-WxH.png
//            (from dark/, on --bg-dark)
//
// No npm dependency. Needs Node 22+ (global WebSocket/fetch) and an installed Edge or Chrome,
// driven headless over the DevTools protocol. Override the browser with BROWSER_PATH.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const BG = flag("--bg") ?? "#ffffff";
const BG_DARK = flag("--bg-dark") ?? "#000000";
// icon.svg often carries its own solid background; maskable and apple-touch must continue it to the edge
const ICON_BG = flag("--icon-bg") ?? BG;
const SPLASH = (flag("--splash") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const [srcArg, outArg] = args;

if (!srcArg || !outArg) {
  console.error("usage: node derive-brand.mjs <BRAND_DIR> <OUT_DIR> [--bg #rrggbb] [--bg-dark #rrggbb] [--icon-bg #rrggbb] [--splash WxH,WxH]");
  process.exit(1);
}
const SRC = path.resolve(srcArg);
const OUT = path.resolve(outArg);
if (![BG, BG_DARK, ICON_BG].every((c) => /^#[0-9a-f]{6}$/i.test(c))) {
  console.error(`--bg, --bg-dark and --icon-bg must be #rrggbb, got ${BG}, ${BG_DARK} and ${ICON_BG}`);
  process.exit(1);
}

// ---- 1. validate the source -------------------------------------------------------------
const THEMES = ["light", "dark"];
const REQUIRED = ["logo.svg", "logo-h.svg", "logo-v.svg"];
const problems = [];
for (const t of THEMES)
  for (const f of REQUIRED)
    if (!existsSync(path.join(SRC, t, f))) problems.push(`missing ${t}/${f}`);
if (problems.length) {
  console.error(`invalid brand folder ${SRC}:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

const has = (rel) => existsSync(path.join(SRC, rel));
/** First existing file of a precedence chain, inside one theme. */
const chain = (theme, names) => {
  for (const n of names) if (has(`${theme}/${n}.svg`)) return `${theme}/${n}.svg`;
  throw new Error(`no source for chain ${names.join(" > ")} in ${theme}`);
};

const FAVICON = chain("light", ["favicon", "mask", "icon", "logo"]);
const APP_ICON = chain("light", ["icon", "logo"]);
const MASK = has("light/mask.svg") ? "light/mask.svg" : null;
// splash background per theme; each theme draws from its own folder
const SPLASH_BG = { light: BG, dark: BG_DARK };

// ---- 2. plan ----------------------------------------------------------------------------
const SVG_COPIES = [
  ...THEMES.flatMap((t) => [
    [`${t}/logo.svg`, `logo-${t}.svg`],
    [`${t}/logo-h.svg`, `logo-h-${t}.svg`],
    [`${t}/logo-v.svg`, `logo-v-${t}.svg`],
  ]),
  [FAVICON, "favicon.svg"],
  ...(MASK ? [[MASK, "mask-icon.svg"]] : []),
];

// frame = canvas/content ratio in percent. inner = size * 100 / frame. Opaque when bg is set.
const PNG_TARGETS = [
  { src: APP_ICON, out: "icon-192.png", w: 192, h: 192, frame: 110, bg: null },
  { src: APP_ICON, out: "icon-512.png", w: 512, h: 512, frame: 110, bg: null },
  { src: APP_ICON, out: "icon-maskable-192.png", w: 192, h: 192, frame: 125, bg: ICON_BG },
  { src: APP_ICON, out: "icon-maskable-512.png", w: 512, h: 512, frame: 125, bg: ICON_BG },
  { src: APP_ICON, out: "apple-touch-icon.png", w: 180, h: 180, frame: 116, bg: ICON_BG },
  { src: FAVICON, out: "favicon-32.png", w: 32, h: 32, frame: 104, bg: null },
  { src: FAVICON, out: "favicon-16.png", w: 16, h: 16, frame: 104, bg: null },
];

for (const spec of SPLASH) {
  const m = /^(\d+)x(\d+)$/.exec(spec);
  if (!m) {
    console.error(`--splash entry must be WIDTHxHEIGHT, got ${spec}`);
    process.exit(1);
  }
  const w = Number(m[1]);
  const h = Number(m[2]);
  for (const t of THEMES) {
    const out = `splash/splash-${t}-${w}x${h}.png`;
    if (has(`${t}/creative.svg`)) {
      // creative is a full-bleed square: cover the canvas, centered. Safe from 2:1 to 1:2.
      PNG_TARGETS.push({ src: `${t}/creative.svg`, out, w, h, cover: true, bg: SPLASH_BG[t] });
    } else {
      // no creative: the wordmark for that orientation, inside the central half of the canvas.
      const src = w >= h ? `${t}/logo-h.svg` : `${t}/logo-v.svg`;
      PNG_TARGETS.push({ src, out, w, h, frame: 200, bg: SPLASH_BG[t] });
    }
  }
}

// ---- 3. svg copies ----------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
if (SPLASH.length) mkdirSync(path.join(OUT, "splash"), { recursive: true });
console.log(`derive-brand\n  from ${SRC}\n  to   ${OUT}\n  bg   ${BG} (light) ${BG_DARK} (dark)\n`);

for (const [src, out] of SVG_COPIES) {
  const from = path.join(SRC, src);
  copyFileSync(from, path.join(OUT, out));
  const kb = statSync(from).size / 1024;
  const warn = kb > 20 ? "   <-- over 20 KB: editor metadata? clean the source" : "";
  console.log(`svg  ${out.padEnd(34)} <- ${src} (${kb.toFixed(1)} KB)${warn}`);
}

// ---- 4. rasterize with a headless browser over CDP --------------------------------------
function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;
  const candidates = [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error("no Edge/Chrome found; set BROWSER_PATH to a Chromium-based browser");
  return found;
}

const profile = mkdtempSync(path.join(os.tmpdir(), "derive-brand-"));
const child = spawn(
  findBrowser(),
  ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);

const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  const timer = setTimeout(() => reject(new Error("browser did not announce a DevTools endpoint in 20 s")), 20000);
  child.stderr.on("data", (d) => {
    buf += d.toString();
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
  child.on("exit", (code) => reject(new Error(`browser exited early (${code})`)));
});

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.addEventListener("open", res, { once: true });
  ws.addEventListener("error", () => rej(new Error("could not connect to the browser")), { once: true });
});
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
  else p.resolve(msg.result);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

let failed = false;
try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  await cdp("Page.enable");
  const { frameTree } = await cdp("Page.getFrameTree");
  // transparent page background, so targets without bg keep their alpha
  await cdp("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });

  for (const t of PNG_TARGETS) {
    const svg = readFileSync(path.join(SRC, t.src));
    const uri = `data:image/svg+xml;base64,${svg.toString("base64")}`;
    let box;
    if (t.cover) {
      const side = Math.max(t.w, t.h);
      box = { left: (t.w - side) / 2, top: (t.h - side) / 2, width: side, height: side };
    } else {
      const iw = (t.w * 100) / t.frame;
      const ih = (t.h * 100) / t.frame;
      box = { left: (t.w - iw) / 2, top: (t.h - ih) / 2, width: iw, height: ih };
    }
    // the whole SVG is one body: an <img>, contained in its box. Nothing inside it is touched.
    const html = `<!doctype html><html><body style="margin:0;overflow:hidden;${t.bg ? `background:${t.bg}` : "background:transparent"}">
<img id="m" src="${uri}" style="position:absolute;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;object-fit:contain">
</body></html>`;
    await cdp("Emulation.setDeviceMetricsOverride", { width: t.w, height: t.h, deviceScaleFactor: 1, mobile: false });
    await cdp("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
    const ready = await cdp("Runtime.evaluate", {
      expression: `document.getElementById("m").decode().then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r("ok")))))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (ready.exceptionDetails) throw new Error(`${t.src} did not render: ${ready.exceptionDetails.text}`);
    const shot = await cdp("Page.captureScreenshot", {
      format: "png",
      clip: { x: 0, y: 0, width: t.w, height: t.h, scale: 1 },
      captureBeyondViewport: true,
    });
    writeFileSync(path.join(OUT, t.out), Buffer.from(shot.data, "base64"));
    const how = t.cover ? "cover" : `frame ${t.frame}`;
    console.log(`png  ${t.out.padEnd(34)} <- ${t.src} ${t.w}x${t.h} ${how}${t.bg ? ` on ${t.bg}` : " transparent"}`);
  }
} catch (err) {
  failed = true;
  console.error(`\nFAILED: ${err.message}`);
} finally {
  try {
    await send("Browser.close");
  } catch {}
  ws.close();
  child.kill();
  await new Promise((r) => setTimeout(r, 400));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}

if (failed) process.exit(1);
console.log("\nok: every image above was derived from the brand folder.");
