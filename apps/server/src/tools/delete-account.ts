/**
 * Exclui uma conta: o arquivo dela e as sessões dela, sem tocar nas outras.
 * Rode com o servidor PARADO (ele tem as sessões em memória e gravaria as antigas por cima):
 *   node src/tools/delete-account.ts <e-mail>     (pasta em DATA_DIR)
 */

import { readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { accountDocName } from "../account/route.ts";
import { createFileDocStore } from "../auth/file-store.ts";
import { SESSIONS_DOC } from "../auth/service.ts";

export async function deleteAccount(directory: string, rawEmail: string): Promise<{ files: number; sessions: number }> {
  const email = rawEmail.trim().toLowerCase();
  const names = await readdir(directory); // pasta errada: falha aqui, sem mexer em nada
  const sessionsFile = `${SESSIONS_DOC}.json`;
  const accountFile = `${await accountDocName(email)}.json`;

  // as sessões primeiro: se o arquivo estiver estragado, para antes de apagar qualquer coisa
  let removed = 0;
  if (names.includes(sessionsFile)) {
    const doc = JSON.parse(await readFile(join(directory, sessionsFile), "utf8")) as {
      sessions: Record<string, { email: string }>;
    };
    const all = Object.entries(doc.sessions);
    const kept = all.filter(([, session]) => session.email !== email);
    removed = all.length - kept.length;
    if (removed > 0) await createFileDocStore(directory).write(SESSIONS_DOC, { ...doc, sessions: Object.fromEntries(kept) });
  }

  // e as sobras de uma gravação interrompida, que podem ter dados desta conta
  const doomed = names.filter(
    (name) =>
      name === accountFile ||
      (name.endsWith(".tmp") && (name.startsWith(`${accountFile}.`) || name.startsWith(`${sessionsFile}.`))),
  );
  for (const name of doomed) await rm(join(directory, name));
  return { files: doomed.length, sessions: removed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const email = process.argv[2];
  const directory = process.env["DATA_DIR"];
  if (!email || !directory) {
    console.error("uso: DATA_DIR=<pasta> node src/tools/delete-account.ts <e-mail>   (com o servidor parado)");
    process.exit(2);
  }
  const { files, sessions } = await deleteAccount(directory, email);
  console.log(`apagados: ${files} arquivo(s) e ${sessions} sessão(ões)${files + sessions === 0 ? "; confira o e-mail" : ""}`);
}
