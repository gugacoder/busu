/** Documentos JSON em disco (só Node): um arquivo por nome, com escrita atômica (temporário + rename). */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DocStore } from "./store.ts";

const fileNameFor = (name: string) => `${name.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;

export function createFileDocStore(directory: string): DocStore {
  // uma escrita por vez por documento: duas gravações seguidas nunca se atropelam
  const queues = new Map<string, Promise<void>>();
  let seq = 0;

  return {
    async read(name) {
      try {
        return JSON.parse(await readFile(join(directory, fileNameFor(name)), "utf8")) as unknown;
      } catch {
        return undefined;
      }
    },
    write(name, value) {
      const file = join(directory, fileNameFor(name));
      const text = JSON.stringify(value);
      const run = async () => {
        await mkdir(directory, { recursive: true });
        const tmp = `${file}.${process.pid}.${++seq}.tmp`;
        await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
        await rename(tmp, file);
      };
      const next = (queues.get(name) ?? Promise.resolve()).then(run, run);
      queues.set(
        name,
        next.catch(() => undefined),
      );
      return next;
    },
  };
}
