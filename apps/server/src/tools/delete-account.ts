/**
 * Exclui uma conta: o arquivo dela, as sessões e tudo o que o acesso guarda dela (situação, fila, convites
 * de e para ela, histórico e "não quero convites"), sem tocar nas outras. Ficam só, sob um HMAC do e-mail e
 * por 1 ano, o contador de convites e a recusa ou remoção, se houve (access/state.ts, `eraseAccount`).
 *
 * Rode com o servidor PARADO (ele tem os dados em memória e gravaria os antigos por cima):
 *   node src/tools/delete-account.ts <e-mail>     (pasta em DATA_DIR; ACCESS_KEY, se o servidor a usa)
 */

import { readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, loadAccessKey } from "../access/key.ts";
import { ACCESS_DOC, eraseAccount, parseState, prune } from "../access/state.ts";
import { accountDocName } from "../account/route.ts";
import { mailboxKey, normalizeEmail } from "../auth/email.ts";
import { createFileDocStore } from "../auth/file-store.ts";
import { SESSIONS_DOC } from "../auth/service.ts";

export interface DeleteResult {
  files: number;
  sessions: number;
  /** Havia algo desta conta no acesso (situação, convites, histórico...). */
  access: boolean;
}

export async function deleteAccount(
  directory: string,
  rawEmail: string,
  options: { accessKey?: string | undefined; now?: number } = {},
): Promise<DeleteResult> {
  const email = normalizeEmail(rawEmail);
  if (!email) throw new Error("este e-mail não é válido");
  const names = await readdir(directory); // pasta errada: falha aqui, sem mexer em nada
  const store = createFileDocStore(directory);
  const accountFile = `${await accountDocName(email)}.json`;

  // primeiro lê tudo: se um arquivo estiver estragado, ou a chave for outra, para antes de apagar qualquer coisa
  const sessionsDoc = (await store.readStrict(SESSIONS_DOC)) as { sessions: Record<string, { email: string }> } | undefined;
  const all = Object.entries(sessionsDoc?.sessions ?? {});
  const kept = all.filter(([, session]) => session.email !== email);
  const accessDoc = await store.readStrict(ACCESS_DOC);
  let erased = false;
  if (accessDoc !== undefined) {
    const state = parseState(accessDoc);
    const hash = createHash(await loadAccessKey(directory, options.accessKey, false));
    if (state.keyCheck !== hash("check", "key")) {
      throw new Error("a chave (ACCESS_KEY ou access.key) não é a que gerou o arquivo de acessos; use a do servidor");
    }
    const rules = { now: options.now ?? Date.now(), fixed: null, hash };
    prune(state, rules);
    erased = eraseAccount(state, email, mailboxKey(email), rules);
    if (erased) await store.write(ACCESS_DOC, state);
  }
  if (kept.length < all.length) await store.write(SESSIONS_DOC, { ...sessionsDoc, sessions: Object.fromEntries(kept) });

  // e as sobras de uma gravação interrompida, que podem ter dados desta conta
  const leftovers = [accountFile, `${SESSIONS_DOC}.json`, `${ACCESS_DOC}.json`];
  const doomed = names.filter(
    (name) => name === accountFile || (name.endsWith(".tmp") && leftovers.some((file) => name.startsWith(`${file}.`))),
  );
  for (const name of doomed) await rm(join(directory, name));
  return { files: doomed.length, sessions: all.length - kept.length, access: erased };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const email = process.argv[2];
  const directory = process.env["DATA_DIR"];
  if (!email || !directory) {
    console.error("uso: DATA_DIR=<pasta> node src/tools/delete-account.ts <e-mail>   (com o servidor parado)");
    process.exit(2);
  }
  try {
    const { files, sessions, access } = await deleteAccount(directory, email, {
      accessKey: process.env["ACCESS_KEY"]?.trim() || undefined,
    });
    console.log(
      `apagados: ${files} arquivo(s) e ${sessions} sessão(ões); dados de acesso: ${access ? "apagados" : "nada a apagar"}` +
        (files + sessions === 0 && !access ? "; confira o e-mail" : ""),
    );
  } catch (error) {
    console.error(`não apaguei nada: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
