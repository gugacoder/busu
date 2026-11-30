/**
 * Documentos JSON em disco (só Node): um arquivo por nome, com escrita atômica (temporário + rename) e
 * um teto para a pasta inteira. No teto, só passa a gravação que não aumenta o uso; ler funciona sempre.
 */

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type DocStore, StorageFullError } from "./store.ts";

const fileNameFor = (name: string) => `${name.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;

/** O disco gasta blocos inteiros: um arquivo de 300 bytes ocupa 4 KB. É isso que conta no teto. */
export const DISK_BLOCK = 4096;
const onDisk = (bytes: number) => Math.ceil(bytes / DISK_BLOCK) * DISK_BLOCK;
const ALERT_AT = 0.8;
const ALERT_EVERY_MS = 60 * 60_000;

export interface FileDocStoreOptions {
  /** Teto da pasta, em bytes ocupados no disco. Sem ele, não há teto. */
  maxBytes?: number;
  /** Documentos que nunca são recusados (mas contam no total). */
  alwaysWrite?: readonly string[];
  log?: (line: string) => void;
}

async function sizeOf(file: string): Promise<number> {
  try {
    return onDisk((await stat(file)).size);
  } catch {
    return 0;
  }
}

export function createFileDocStore(directory: string, options: FileDocStoreOptions = {}): DocStore {
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
  const alwaysWrite = new Set(options.alwaysWrite);
  const log = options.log ?? console.warn;
  // uma escrita por vez na pasta: gravações seguidas não se atropelam nem passam juntas do teto
  let chain: Promise<void> = Promise.resolve();
  let seq = 0;
  const lastAlert = { near: Number.NEGATIVE_INFINITY, refused: Number.NEGATIVE_INFINITY };

  /** Medido só quando um arquivo cresce: apagar um à mão devolve o espaço sem reiniciar o servidor. */
  async function usage(): Promise<number> {
    const names = await readdir(directory);
    let total = 0;
    for (let i = 0; i < names.length; i += 100) {
      const sizes = await Promise.all(names.slice(i, i + 100).map((name) => sizeOf(join(directory, name))));
      for (const size of sizes) total += size;
    }
    return total;
  }

  function alert(kind: keyof typeof lastAlert, used: number): void {
    const t = Date.now();
    if (t - lastAlert[kind] < ALERT_EVERY_MS) return;
    lastAlert[kind] = t;
    const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
    const what = kind === "refused" ? "gravação recusada por falta de espaço" : "perto do teto";
    log(`dados: ${what}; ${mb(used)} de ${mb(maxBytes)} MB em uso (DATA_DIR_MAX_MB)`);
  }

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
        if (Number.isFinite(maxBytes)) {
          const before = await sizeOf(file);
          const after = onDisk(Buffer.byteLength(text));
          if (after > before) {
            const used = await usage();
            const next = used - before + after;
            if (next > maxBytes && !alwaysWrite.has(name)) {
              alert("refused", used);
              throw new StorageFullError();
            }
            if (next >= maxBytes * ALERT_AT) alert("near", next);
          }
        }
        const tmp = `${file}.${process.pid}.${++seq}.tmp`;
        try {
          await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
          await rename(tmp, file);
        } catch (error) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw error;
        }
      };
      const result = chain.then(run);
      chain = result.catch(() => undefined);
      return result;
    },
  };
}
