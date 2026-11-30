/*
  A sessão, vista pelo app. Quem prova a sessão é um cookie HttpOnly que o JavaScript não lê:
  o app pergunta ao servidor (`GET /api/auth/me`) e guarda aqui só o estado.
  Um 401 em qualquer rota de dados chama `reportUnauthorized()` e a casca mostra a tela de entrada; um 403
  chama `reportNoAccess()` e a casca pergunta de novo em que situação a pessoa está.
*/
import type { AccessInfo } from "../access/types.ts";
import { createStore, useStore } from "../lib/store.ts";

export type SessionState =
  /** Ainda perguntando ao servidor. */
  | { status: "loading" }
  /** Sem sessão: tela de entrada. `expired` quando havia uma e ela venceu no meio do uso. */
  | { status: "out"; expired: boolean }
  /** Com sessão. `offline`: o servidor não respondeu; vale a cópia do aparelho. */
  | { status: "in"; email: string; offline: boolean }
  /** Com sessão, sem acesso: só a própria situação (na fila, recusado, removido, sem pedido). */
  | { status: "restricted"; email: string; access: AccessInfo }
  /** A sessão acabou porque o acesso foi removido; a cópia deste aparelho já foi apagada. */
  | { status: "removed" };

export const sessionStore = createStore<SessionState>({ status: "loading" });

/** O papel e os convites de quem está com acesso. `null`: ainda não se sabe (por exemplo, abriu sem rede). */
export const accessStore = createStore<AccessInfo | null>(null);

export function useSession(): SessionState {
  return useStore(sessionStore);
}

/** Uma rota de dados respondeu 401: a sessão acabou. O que está na tela fica onde está. */
export function reportUnauthorized(): void {
  const s = sessionStore.get();
  if (s.status === "in") sessionStore.set({ status: "out", expired: true });
}

/** Sobe 1 quando o servidor diz que esta conta não pode algo que a tela achava que podia. */
export const accessDoubt = createStore(0);

/** Uma rota respondeu 403: o acesso ou o papel mudou com a tela aberta. Quem confere é a guarda (Gate.tsx). */
export function reportNoAccess(): void {
  accessDoubt.set(accessDoubt.get() + 1);
}

/** Para toda rota que exige acesso: leva o 401 e o 403 à casca. */
export function reportStatus(status: number | undefined): void {
  if (status === 401) reportUnauthorized();
  else if (status === 403) reportNoAccess();
}

export const AUTH_TIMEOUT_MS = 10_000;

export type AuthFailureReason = "network" | "request" | "limited" | "unavailable" | "server";

export type AuthResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: AuthFailureReason; status?: number; message: string; retryAfterS?: number; code?: string };

const MESSAGES: Record<AuthFailureReason, string> = {
  network: "Sem conexão com o servidor. Confira a internet e tente de novo.",
  request: "Não deu certo. Confira o que digitou e tente de novo.",
  limited: "Muitas tentativas em pouco tempo. Espere um pouco e tente de novo.",
  unavailable: "O serviço não está disponível agora. Tente mais tarde.",
  server: "O servidor não respondeu direito. Tente de novo em instantes.",
};

/** Chamada às rotas de login e de conta: JSON, cookie da mesma origem, tempo limite, falha com mensagem. */
export async function authCall<T>(method: "GET" | "POST" | "PUT", url: string, body?: unknown): Promise<AuthResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.ok && data !== null) return { ok: true, data: data as T };
    const said = typeof data === "object" && data !== null ? (data as { error?: unknown; retryAfterS?: unknown; reason?: unknown }) : {};
    const reason: AuthFailureReason =
      res.status === 429 ? "limited" : res.status === 503 ? "unavailable" : res.status >= 400 && res.status < 500 ? "request" : "server";
    return {
      ok: false,
      reason,
      status: res.status,
      // o 507 (sem espaço) é explicado pelo próprio servidor
      message: typeof said.error === "string" && (reason !== "server" || res.status === 507) ? said.error : MESSAGES[reason],
      ...(typeof said.retryAfterS === "number" ? { retryAfterS: said.retryAfterS } : {}),
      ...(typeof said.reason === "string" ? { code: said.reason } : {}),
    };
  } catch {
    return { ok: false, reason: "network", message: MESSAGES.network };
  } finally {
    clearTimeout(timer);
  }
}

export interface SessionResponse {
  email: string;
  access: AccessInfo;
}

export const requestLoginCode = (email: string) => authCall<{ ok: true }>("POST", "/api/auth/request", { email });
export const verifyLoginCode = (email: string, code: string) => authCall<SessionResponse>("POST", "/api/auth/verify", { email, code });
export const fetchMe = () => authCall<SessionResponse>("GET", "/api/auth/me");
export const postLogout = (everywhere = false) =>
  authCall<{ ok: true }>("POST", everywhere ? "/api/auth/logout-all" : "/api/auth/logout", {});
