/** Entrega o front pronto (build do Vite). Depende de Node (disco): fica fora do núcleo. */

import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { Hono } from "hono";
import { compress } from "hono/compress";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const NO_CACHE = new Set(["index.html", "sw.js", "manifest.webmanifest", "registerSW.js"]);

function cacheControl(rel: string): string {
  if (NO_CACHE.has(rel)) return "no-cache";
  // nome com hash do conteúdo: os assets do Vite e a biblioteca do service worker (workbox-<hash>.js)
  if (rel.startsWith("assets/") || /^workbox-[0-9a-f]{8,}\.js$/.test(rel)) return "public, max-age=31536000, immutable";
  return "public, max-age=3600";
}

function fileIn(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const full = normalize(join(root, decoded));
  if (full !== root && !full.startsWith(root + sep)) return null;
  try {
    return statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

/** Liga o front ao app. Devolve `false` (e não mexe em nada) se a pasta do build não existe. */
export function mountStatic(app: Hono, distDir: string): boolean {
  if (!existsSync(join(distDir, "index.html"))) return false;
  const root = normalize(distDir).replace(/[\\/]+$/, "");
  const toRel = (full: string) => full.slice(root.length + 1).split(sep).join("/");

  app.use("*", compress());
  app.get("*", async (c) => {
    const path = c.req.path;
    if (path === "/health" || path === "/api" || path.startsWith("/api/")) return c.notFound();
    let file = fileIn(root, path);
    if (!file) {
      if (extname(path)) return c.notFound(); // arquivo que não existe: 404, não o app
      file = join(root, "index.html");
    }
    const rel = toRel(file);
    const body = await readFile(file);
    return c.body(body, 200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": cacheControl(rel),
    });
  });
  return true;
}
