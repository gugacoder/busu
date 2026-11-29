import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { mountStatic } from "../src/static.ts";

let dir: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "onibus-dist-"));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), "<!doctype html><title>app</title>");
  await writeFile(join(dir, "assets", "app-abc123.js"), "console.log(1)");
  await writeFile(join(dir, "sw.js"), "self.x=1");
  await writeFile(join(dir, "workbox-2fbc6a65.js"), "self.w=1");
  await writeFile(join(dir, "manifest.webmanifest"), "{}");
  await writeFile(join(dir, "icon.png"), "png");
  app = createApp();
  expect(mountStatic(app, dir)).toBe(true);
});

describe("front estático", () => {
  it("/ e rotas do app devolvem o index.html", async () => {
    for (const p of ["/", "/explorar?x=1", "/novo"]) {
      const res = await app.request(p);
      expect(res.status, p).toBe(200);
      expect(await res.text()).toContain("<title>app</title>");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("content-type")).toMatch(/text\/html/);
    }
  });
  it("assets com hash: cache longo", async () => {
    const res = await app.request("/assets/app-abc123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-type")).toMatch(/javascript/);
  });
  it("biblioteca do service worker (nome com hash, na raiz): cache longo", async () => {
    const res = await app.request("/workbox-2fbc6a65.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });
  it("sw.js e manifesto: no-cache e tipo certo", async () => {
    const sw = await app.request("/sw.js");
    expect(sw.headers.get("cache-control")).toBe("no-cache");
    expect(sw.headers.get("content-type")).toMatch(/javascript/);
    const m = await app.request("/manifest.webmanifest");
    expect(m.headers.get("cache-control")).toBe("no-cache");
    expect(m.headers.get("content-type")).toMatch(/^application\/manifest\+json/);
  });
  it("demais arquivos: 1 hora; arquivo inexistente: 404", async () => {
    expect((await app.request("/icon.png")).headers.get("cache-control")).toBe("public, max-age=3600");
    expect((await app.request("/nao-existe.png")).status).toBe(404);
    expect((await app.request("/../package.json")).status).toBe(404);
  });
  it("/health e /api não são engolidos", async () => {
    const h = await app.request("/health");
    expect(await h.json()).toEqual({ ok: true });
    expect((await app.request("/api/nada")).status).toBe(404);
    expect((await app.request("/api/stops/near?at=-21.7,-43.3")).status).toBe(503);
  });
  it("sem a pasta do build, a API segue normal", async () => {
    const bare = createApp();
    expect(mountStatic(bare, join(dir, "nada"))).toBe(false);
    expect((await bare.request("/health")).status).toBe(200);
    expect((await bare.request("/")).status).toBe(404);
  });
});
