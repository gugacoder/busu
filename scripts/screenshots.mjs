#!/usr/bin/env node
// Tira as capturas de tela do manifesto (convite de instalação) do app de verdade, rodando.
// Uso: npm run screenshots [-- http://127.0.0.1:8787]
//   grava apps/web/public/screenshots/narrow.png (celular) e wide.png (tela larga).
// A tela é o Explorar entre dois lugares públicos do centro; nada de endereço de pessoa.
// O que aparece são os ônibus daquela hora: rodar de novo dá outra imagem.
//
// O app pede login: entre com uma conta de teste (teste@example.com) num servidor à parte, com DATA_DIR
// próprio e AUTH_DEV_LOG_CODES=1, e passe o valor do cookie busu_session pela variável SCREENSHOT_SESSION.
// A sessão nunca fica no repositório.
//
// Precisa de Node 22+ e de um Edge ou Chrome instalado (ou BROWSER_PATH apontando para um).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web", "public", "screenshots");

const session = process.env.SCREENSHOT_SESSION;
if (!session) {
  console.error("FALHOU: falta SCREENSHOT_SESSION (o cookie busu_session de uma conta de teste; veja o começo deste arquivo)");
  process.exit(1);
}

const q = new URLSearchParams({ de: "-21.7612,-43.3497", deNome: "Parque Halfeld", para: "-21.7397,-43.3742", paraNome: "Rodoviária" });
const PAGE = `${base}/explorar?${q}`;
const SHOTS = [
  { file: "narrow.png", width: 390, height: 844, scale: 3, mobile: true },
  { file: "wide.png", width: 1920, height: 1080, scale: 1, mobile: false },
];

function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;
  const found = [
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
  ].find((c) => existsSync(c));
  if (!found) throw new Error("não achei Edge nem Chrome; aponte um em BROWSER_PATH");
  return found;
}

const profile = mkdtempSync(join(os.tmpdir(), "busu-shots-"));
const child = spawn(
  findBrowser(),
  ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  const timer = setTimeout(() => reject(new Error("o navegador não abriu a porta de depuração em 20 s")), 20000);
  child.stderr.on("data", (d) => {
    buf += d.toString();
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
  child.on("exit", (code) => reject(new Error(`o navegador fechou cedo (${code})`)));
});
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.addEventListener("open", res, { once: true });
  ws.addEventListener("error", () => rej(new Error("não consegui falar com o navegador")), { once: true });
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = false;
try {
  mkdirSync(out, { recursive: true });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  await cdp("Page.enable");
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await cdp("Emulation.setTimezoneOverride", { timezoneId: "America/Sao_Paulo" });
  await cdp("Emulation.setLocaleOverride", { locale: "pt-BR" });

  await cdp("Network.setCookie", { name: "busu_session", value: session, url: base, httpOnly: true, sameSite: "Lax" });

  for (const s of SHOTS) {
    await cdp("Emulation.setDeviceMetricsOverride", { width: s.width, height: s.height, deviceScaleFactor: s.scale, mobile: s.mobile });
    await cdp("Page.navigate", { url: PAGE });
    // espera a resposta dos ônibus: a tela existe, sem esqueleto e sem "buscando"
    // (num servidor recém-ligado a primeira busca num lugar demora: ele ainda está conhecendo as linhas)
    const deadline = Date.now() + 180000;
    for (;;) {
      await sleep(1000);
      const r = await cdp("Runtime.evaluate", {
        expression: `document.querySelector(".login-form") ? "login" : Boolean(document.querySelector("h1")) && !document.querySelector(".skel") && document.readyState === "complete" && !/buscando\.\.\.|buscando…/.test(document.body.innerText)`,
        returnByValue: true,
      });
      if (r.result.value === "login") throw new Error("a sessão de SCREENSHOT_SESSION não vale neste servidor: apareceu a tela de entrada");
      if (r.result.value === true) break;
      if (Date.now() > deadline) throw new Error(`${s.file}: a tela não terminou de carregar em 3 min`);
    }
    await sleep(1500);
    const shot = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, s.file), Buffer.from(shot.data, "base64"));
    console.log(`${s.file}  ${s.width * s.scale}x${s.height * s.scale}  <- ${PAGE}`);
  }
} catch (err) {
  failed = true;
  console.error(`FALHOU: ${err.message}`);
} finally {
  try {
    await send("Browser.close");
  } catch {}
  ws.close();
  child.kill();
  await sleep(400);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
if (failed) process.exit(1);
