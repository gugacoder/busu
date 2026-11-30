/*
  A sessão, vista pelo app. Quem prova a sessão é um cookie HttpOnly que o JavaScript não lê:
  o app pergunta ao servidor (`GET /api/auth/me`) e guarda aqui só o estado.
  Um 401 em qualquer rota de dados chama `reportUnauthorized()` e a casca mostra a tela de entrada.
*/
import { createStore, useStore } from "../lib/store.ts";

export type SessionState =
  /** Ainda perguntando ao servidor. */
  | { status: "loading" }
  /** Sem sessão: tela de entrada. `expired` quando havia uma e ela venceu no meio do uso. */
  | { status: "out"; expired: boolean }
  /** Com sessão. `offline`: o servidor não respondeu; vale a cópia do aparelho. */
  | { status: "in"; email: string; offline: boolean };

export const sessionStore = createStore<SessionState>({ status: "loading" });

export function useSession(): SessionState {
  return useStore(sessionStore);
}

/** Uma rota de dados respondeu 401: a sessão acabou. O que está na tela fica onde está. */
export function reportUnauthorized(): void {
  const s = sessionStore.get();
  if (s.status === "in") sessionStore.set({ status: "out", expired: true });
}

export const AUTH_TIMEOUT_MS = 10_000;

export type AuthFailureReason = "network" | "request" | "limited" | "unavailable" | "server";

export type AuthResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: AuthFailureReason; status?: number; message: string; retryAfterS?: number };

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
    const said = typeof data === "object" && data !== null ? (data as { error?: unknown; retryAfterS?: unknown }) : {};
    const reason: AuthFailureReason =
      res.status === 429 ? "limited" : res.status === 503 ? "unavailable" : res.status >= 400 && res.status < 500 ? "request" : "server";
    return {
      ok: false,
      reason,
      status: res.status,
      message: typeof said.error === "string" && reason !== "server" ? said.error : MESSAGES[reason],
      ...(typeof said.retryAfterS === "number" ? { retryAfterS: said.retryAfterS } : {}),
    };
  } catch {
    return { ok: false, reason: "network", message: MESSAGES.network };
  } finally {
    clearTimeout(timer);
  }
}

export const requestLoginCode = (email: string) => authCall<{ ok: true }>("POST", "/api/auth/request", { email });
export const verifyLoginCode = (email: string, code: string) => authCall<{ email: string }>("POST", "/api/auth/verify", { email, code });
export const fetchMe = () => authCall<{ email: string }>("GET", "/api/auth/me");
export const postLogout = () => authCall<{ ok: true }>("POST", "/api/auth/logout", {});
