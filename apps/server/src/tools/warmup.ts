/** Comando `npm run warmup`: lê os argumentos e monta as peças; a lógica está em `warmup-run.ts`. */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createCachedLoader } from "../cache/cached-loader.ts";
import { createDiskStore } from "../cache/disk-store.ts";
import { createMobilibusHttp, createMobilibusRawApi, createMobilibusSource } from "../source/mobilibus/index.ts";
import { seedFixtures } from "./seed-fixtures.ts";
import { runWarmup } from "./warmup-run.ts";

const { values } = parseArgs({
  options: {
    "pause-ms": { type: "string", default: "1200" },
    "max-errors": { type: "string", default: "3" },
    "max-calls": { type: "string" },
    routes: { type: "string" },
    "seed-fixtures": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});

const num = (name: string, text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`Valor inválido para --${name}: ${text}`);
    process.exit(2);
  }
  return n;
};

// Mesma pasta que o servidor usa (`src/node.ts`).
const cacheDir = process.env["CACHE_DIR"] ?? fileURLToPath(new URL("../../.cache/", import.meta.url));
const store = createDiskStore(cacheDir);
const source = createMobilibusSource({
  api: createMobilibusRawApi(createMobilibusHttp({ minPauseMs: num("pause-ms", values["pause-ms"]) ?? 1200 })),
  cache: createCachedLoader({ store }),
});

if (values["seed-fixtures"]) {
  const n = await seedFixtures(store, Date.now());
  console.log(`${n} respostas das fixtures gravadas no cache (${cacheDir}).`);
}

const maxCalls = num("max-calls", values["max-calls"]);
const summary = await runWarmup({
  source,
  store,
  now: () => Date.now(),
  out: (line) => console.log(line),
  options: {
    maxErrors: num("max-errors", values["max-errors"]) ?? 3,
    ...(maxCalls !== undefined ? { maxCalls } : {}),
    ...(values.routes ? { routes: values.routes.split(",").map((s) => s.trim()) } : {}),
    dryRun: values["dry-run"],
  },
});
process.exit(summary.exitCode);
