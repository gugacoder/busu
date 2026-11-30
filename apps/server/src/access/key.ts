/** A chave dos HMAC do acesso (só Node): vem de `ACCESS_KEY` ou de um arquivo em DATA_DIR, criado na primeira vez. */

import { createHmac, randomBytes } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Rules } from "./state.ts";

export const KEY_FILE = "access.key";
export const MIN_KEY_LENGTH = 32;

/** Nunca troca uma chave que existe: sem ela, as recusas e os limites guardados não seriam reconhecidos. */
export async function loadAccessKey(directory: string, fromEnv?: string, create = true): Promise<string> {
  if (fromEnv) return fromEnv;
  const file = join(directory, KEY_FILE);
  if (create) {
    await mkdir(directory, { recursive: true });
    try {
      const handle = await open(file, "wx", 0o600); // só se não existir
      try {
        const key = randomBytes(32).toString("hex");
        await handle.writeFile(key);
        await handle.sync();
        return key;
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const key = (await readFile(file, "utf8")).trim();
  if (key.length < MIN_KEY_LENGTH) throw new Error(`a chave em ${KEY_FILE} está estragada; restaure-a da cópia de segurança`);
  return key;
}

export function createHash(key: string): Rules["hash"] {
  return (use, text) => createHmac("sha256", key).update(`busu-${use}:${text}`).digest("hex").slice(0, 32);
}
