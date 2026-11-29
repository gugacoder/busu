/** Cache em disco (só Node): um arquivo JSON por chave. Não faz parte do núcleo de borda. */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CacheEntry, CacheStore } from "./cache-store.ts";

function fileNameFor(key: string): string {
  return `${key.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;
}

export function createDiskStore(directory: string): CacheStore {
  return {
    async get(key) {
      try {
        const text = await readFile(join(directory, fileNameFor(key)), "utf8");
        const parsed = JSON.parse(text) as Partial<CacheEntry> | null;
        if (!parsed || typeof parsed.storedAt !== "number" || !("value" in parsed)) {
          return undefined;
        }
        return { value: parsed.value, storedAt: parsed.storedAt };
      } catch {
        // arquivo ausente ou corrompido: como se não houvesse
        return undefined;
      }
    },
    async set(key, entry) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, fileNameFor(key)), JSON.stringify(entry), "utf8");
    },
    /** Devolve o nome do arquivo sem `.json`; igual à chave quando ela só tem [A-Za-z0-9._-]. */
    async keys(prefix) {
      let names: string[];
      try {
        names = await readdir(directory);
      } catch {
        return [];
      }
      return names
        .filter((n) => n.endsWith(".json"))
        .map((n) => n.slice(0, -".json".length))
        .filter((k) => k.startsWith(prefix));
    },
  };
}
