/**
 * Envio pela Hostinger Mail API.
 *   1. GET  {base}/api/v1/me                           descobre as caixas da chave (uma vez, com cache)
 *   2. POST {base}/api/v1/mailboxes/{resourceId}/send  envia; sucesso é 204 sem corpo
 * A caixa usada é a de endereço igual a MAIL_FROM; se a chave não a tem, é erro (nunca "a primeira da lista").
 * O registro leva só o status e o destinatário mascarado: nunca a chave, o código ou o texto.
 */

import { loginCodeMessage, type Mailer, type MailMessage, maskEmail } from "./mailer.ts";

export const DEFAULT_MAIL_API_BASE = "https://api.mail.hostinger.com";
export const MAIL_TIMEOUT_MS = 10_000;
export const MAIL_DISPLAY_NAME = "Busu";

export interface HostingerMailerOptions {
  apiKey: string;
  /** O endereço da caixa que envia (MAIL_FROM). */
  from: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

/** O corpo do pedido de envio: o único lugar a mexer se o contrato mudar. */
export function buildSendBody(to: string, { subject, text }: MailMessage): Record<string, unknown> {
  return { to: [to], subject, text, displayName: MAIL_DISPLAY_NAME };
}

export function createHostingerMailer(options: HostingerMailerOptions): Mailer {
  const base = (options.baseUrl || DEFAULT_MAIL_API_BASE).replace(/\/+$/, "");
  const from = options.from.trim().toLowerCase();
  const timeoutMs = options.timeoutMs ?? MAIL_TIMEOUT_MS;
  const doFetch = options.fetchImpl ?? fetch;
  const log = options.log ?? console.log;
  const auth = { authorization: `Bearer ${options.apiKey}` };

  async function call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new Error(timedOut ? "o serviço de e-mail demorou demais" : "o serviço de e-mail não respondeu");
    }
  }

  let mailbox: Promise<string> | null = null;
  async function findMailbox(): Promise<string> {
    const res = await call(`${base}/api/v1/me`, { headers: { ...auth, accept: "application/json" } });
    if (!res.ok) throw new Error(`o serviço de e-mail recusou a consulta das caixas (status ${res.status})`);
    const body = (await res.json().catch(() => null)) as { data?: { mailboxes?: unknown } } | null;
    const raw = body?.data?.mailboxes;
    const list = Array.isArray(raw) ? (raw as ({ address?: unknown; resourceId?: unknown } | null)[]) : [];
    const found = list.find((m) => typeof m?.address === "string" && m.address.trim().toLowerCase() === from);
    const id = found?.resourceId;
    if ((typeof id !== "string" && typeof id !== "number") || id === "") {
      throw new Error("a chave do serviço de e-mail não tem a caixa de MAIL_FROM");
    }
    return String(id);
  }

  async function send(kind: string, email: string, message: MailMessage): Promise<void> {
    // descobre a caixa na primeira vez; se falhar, a próxima tentativa procura de novo
    mailbox ??= findMailbox().catch((error: unknown) => {
      mailbox = null;
      throw error;
    });
    const resourceId = await mailbox;
    const res = await call(`${base}/api/v1/mailboxes/${encodeURIComponent(resourceId)}/send`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(buildSendBody(email, message)),
    });
    log(`${kind}: status ${res.status} para ${maskEmail(email)}`);
    if (res.status !== 204) throw new Error(`o serviço de e-mail recusou o envio (status ${res.status})`);
  }

  return {
    sendLoginCode: (email, code) => send("e-mail de login", email, loginCodeMessage(code)),
    sendNotice: (email, message) => send("aviso por e-mail", email, message),
  };
}
