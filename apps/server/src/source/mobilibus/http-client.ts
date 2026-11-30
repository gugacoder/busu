import {
  DEFAULT_MIN_PAUSE_MS,
  DEFAULT_TIMEOUT_MS,
  MOBILIBUS_BASE_URL,
  MOBILIBUS_PROJECT_ID,
  MOBILIBUS_USER_AGENT,
} from "./config.ts";
import { MobilibusError } from "./errors.ts";
import { createCallQueue } from "../call-queue.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MobilibusHttpOptions {
  baseUrl?: string;
  projectId?: number;
  userAgent?: string;
  /** Pausa mínima entre o fim de uma chamada e o início da seguinte. */
  minPauseMs?: number;
  timeoutMs?: number;
  /** Teto de chamadas pendentes, contando a que está em execução (padrão 10). */
  maxPending?: number;
  /** Injetável para os testes não tocarem a rede. */
  fetch?: FetchLike;
  /** Relógio e espera injetáveis (testes). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface MobilibusHttp {
  /**
   * GET de um endpoint do projeto fixo, na fila (uma chamada por vez). Sem vaga, ou com `signal`
   * abortado antes de a chamada começar, lança `SourceBusyError`.
   */
  get(endpoint: string, params?: Record<string, string | number>, signal?: AbortSignal): Promise<unknown>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createMobilibusHttp(options: MobilibusHttpOptions = {}): MobilibusHttp {
  const baseUrl = options.baseUrl ?? MOBILIBUS_BASE_URL;
  const projectId = options.projectId ?? MOBILIBUS_PROJECT_ID;
  const userAgent = options.userAgent ?? MOBILIBUS_USER_AGENT;
  const minPauseMs = options.minPauseMs ?? DEFAULT_MIN_PAUSE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  const queue = createCallQueue({
    minPauseMs,
    now,
    sleep,
    ...(options.maxPending !== undefined ? { maxPending: options.maxPending } : {}),
  });

  function buildUrl(endpoint: string, params: Record<string, string | number>): string {
    const query = new URLSearchParams({ project_id: String(projectId) });
    for (const [key, value] of Object.entries(params)) query.set(key, String(value));
    return `${baseUrl}${endpoint}?${query.toString()}`;
  }

  async function request(endpoint: string, url: string): Promise<unknown> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      let response: Response;
      try {
        response = await doFetch(url, {
          headers: { "User-Agent": userAgent, Accept: "application/json" },
          signal: controller.signal,
        });
      } catch (cause) {
        throw timedOut
          ? new MobilibusError("timeout", endpoint, `sem resposta em ${timeoutMs} ms`, { cause })
          : new MobilibusError("network", endpoint, "falha de rede", { cause });
      }

      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.text()).slice(0, 200);
        } catch {
          // corpo ilegível: o status basta
        }
        throw new MobilibusError("http", endpoint, `HTTP ${response.status} ${detail}`.trim(), {
          status: response.status,
        });
      }

      try {
        return await response.json();
      } catch (cause) {
        throw timedOut
          ? new MobilibusError("timeout", endpoint, `sem resposta em ${timeoutMs} ms`, { cause })
          : new MobilibusError("invalid-response", endpoint, "resposta não é JSON", { cause });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get(endpoint, params = {}, signal) {
      const url = buildUrl(endpoint, params);
      return queue.run(() => request(endpoint, url), signal);
    },
  };
}
