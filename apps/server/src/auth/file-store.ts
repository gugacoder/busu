/**
 * Documentos JSON em disco (só Node): um arquivo por nome, com escrita atômica (temporário + rename) e
 * um teto para a pasta inteira. No teto, só passa a gravação que não aumenta o uso; ler funciona sempre.
 */

import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { type DocStore, StorageFullError } from "./store.ts";

const fileNameFor = (name: string) => `${name.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;

/** O disco gasta blocos inteiros: um arquivo de 300 bytes ocupa 4 KB. É isso que conta no teto. */
export const DISK_BLOCK = 4096;
const onDisk = (bytes: number) => Math.ceil(bytes / DISK_BLOCK) * DISK_BLOCK;
const ALERT_AT = 0.8;
const ALERT_EVERY_MS = 60 * 60_000;
/** De quanto em quanto tempo a pasta é medida de novo, para notar o que mudou por fora (um arquivo apagado à mão). */
export const REMEASURE_MS = 10 * 60_000;
/** Antes de recusar por falta de espaço, uma medida com esta idade ou mais é refeita. */
export const REMEASURE_BEFORE_REFUSAL_MS = 60_000;

export interface FileDocStoreOptions {
  /** Teto da pasta, em bytes ocupados no disco. Sem ele, não há teto. */
  maxBytes?: number;
  /** Documentos que nunca são recusados (mas contam no total). */
  alwaysWrite?: readonly string[];
  log?: (line: string) => void;
  now?: () => number;
  /** Chamada a cada medição da pasta inteira (testes). */
  onMeasure?: () => void;
}

async function sizeOf(file: string): Promise<number> {
  try {
    return onDisk((await stat(file)).size);
  } catch {
    return 0;
  }
}

/** Firma a troca de nome no disco. O Windows não deixa abrir uma pasta para isto: lá, vale o rename. */
async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function createFileDocStore(directory: string, options: FileDocStoreOptions = {}): DocStore {
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
  const alwaysWrite = new Set(options.alwaysWrite);
  const log = options.log ?? console.warn;
  const now = options.now ?? Date.now;
  // uma escrita por vez na pasta: gravações seguidas não se atropelam nem passam juntas do teto
  let chain: Promise<void> = Promise.resolve();
  let seq = 0;
  const lastAlert = { near: Number.NEGATIVE_INFINITY, refused: Number.NEGATIVE_INFINITY };

  /** O uso da pasta, atualizado a cada troca. Só é lido e mudado dentro da fila de escrita. */
  let measured: { used: number; at: number } | null = null;

  /** O uso da pasta; mede tudo de novo se não há medida ou se ela tem `maxAgeMs` ou mais. */
  async function usage(maxAgeMs: number): Promise<number> {
    const t = now();
    if (measured && t >= measured.at && t - measured.at < maxAgeMs) return measured.used;
    options.onMeasure?.();
    const names = await readdir(directory);
    let total = 0;
    for (let i = 0; i < names.length; i += 100) {
      const sizes = await Promise.all(names.slice(i, i + 100).map((name) => sizeOf(join(directory, name))));
      for (const size of sizes) total += size;
    }
    measured = { used: total, at: t };
    return total;
  }

  function alert(kind: keyof typeof lastAlert, used: number): void {
    const t = now();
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
    async readStrict(name) {
      let text: string;
      try {
        text = await readFile(join(directory, fileNameFor(name)), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error(`o arquivo ${fileNameFor(name)} está estragado`);
      }
    },
    write(name, value, { force = false } = {}) {
      const file = join(directory, fileNameFor(name));
      const text = JSON.stringify(value);
      const run = async () => {
        await mkdir(directory, { recursive: true });
        let growth = 0;
        if (Number.isFinite(maxBytes)) {
          growth = onDisk(Buffer.byteLength(text)) - (await sizeOf(file));
          if (growth > 0) {
            const refusable = !force && !alwaysWrite.has(name);
            let used = await usage(REMEASURE_MS);
            if (refusable && used + growth > maxBytes) used = await usage(REMEASURE_BEFORE_REFUSAL_MS);
            const next = used + growth;
            if (refusable && next > maxBytes) {
              alert("refused", used);
              throw new StorageFullError();
            }
            if (next >= maxBytes * ALERT_AT) alert("near", next);
          }
        }
        const tmp = `${file}.${process.pid}.${++seq}.tmp`;
        try {
          const handle = await open(tmp, "w", 0o600);
          try {
            await handle.writeFile(text, "utf8");
            await handle.sync(); // no disco antes de tomar o lugar do anterior
          } finally {
            await handle.close();
          }
          await rename(tmp, file);
          if (measured) measured.used += growth; // só depois da troca
          await syncDirectory(directory);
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
