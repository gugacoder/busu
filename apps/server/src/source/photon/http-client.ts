import {
  DEFAULT_MIN_PAUSE_MS,
  DEFAULT_TIMEOUT_MS,
  JF_BBOX,
  JF_CENTER,
  PHOTON_BASE_URL,
  PHOTON_USER_AGENT,
  UPSTREAM_LIMIT,
} from "./config.ts";
import { PhotonError } from "./errors.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PhotonHttpOptions {
  baseUrl?: string;
  userAgent?: string;
  /** Pausa mínima entre o fim de uma chamada e o início da seguinte. */
  minPauseMs?: number;
  timeoutMs?: number;
  /** Quantos resultados pedir. */
  limit?: number;
  /** Injetável para os testes não tocarem a rede. */
  fetch?: FetchLike;
  /** Relógio e espera injetáveis (testes). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface PhotonHttp {
  /**
   * Busca um texto, na fila (uma chamada por vez), preso à caixa de Juiz de Fora.
   * O que sai daqui para fora é só o texto: nenhuma posição da pessoa, nenhum identificador.
   */
  search(text: string): Promise<unknown>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createPhotonHttp(options: PhotonHttpOptions = {}): PhotonHttp {
  const baseUrl = options.baseUrl ?? PHOTON_BASE_URL;
  const userAgent = options.userAgent ?? PHOTON_USER_AGENT;
  const minPauseMs = options.minPauseMs ?? DEFAULT_MIN_PAUSE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const limit = options.limit ?? UPSTREAM_LIMIT;
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  let tail: Promise<unknown> = Promise.resolve();
  let lastFinishedAt: number | undefined;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(async () => {
      if (lastFinishedAt !== undefined) {
        const wait = lastFinishedAt + minPauseMs - now();
        if (wait > 0) await sleep(wait);
      }
      try {
        return await task();
      } finally {
        lastFinishedAt = now();
      }
    });
    tail = run.catch(() => undefined);
    return run;
  }

  function buildUrl(text: string): string {
    const query = new URLSearchParams({
      q: text,
      lat: String(JF_CENTER.lat),
      lon: String(JF_CENTER.lng),
      limit: String(limit),
      bbox: `${JF_BBOX.west},${JF_BBOX.south},${JF_BBOX.east},${JF_BBOX.north}`,
    });
    return `${baseUrl}?${query.toString()}`;
  }

  async function request(url: string): Promise<unknown> {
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
          ? new PhotonError("timeout", `sem resposta em ${timeoutMs} ms`, { cause })
          : new PhotonError("network", "falha de rede", { cause });
      }

      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.text()).slice(0, 200);
        } catch {
          // corpo ilegível: o status basta
        }
        throw new PhotonError("http", `HTTP ${response.status} ${detail}`.trim(), { status: response.status });
      }

      try {
        return await response.json();
      } catch (cause) {
        throw timedOut
          ? new PhotonError("timeout", `sem resposta em ${timeoutMs} ms`, { cause })
          : new PhotonError("invalid-response", "resposta não é JSON", { cause });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    search(text) {
      const url = buildUrl(text);
      return enqueue(() => request(url));
    },
  };
}
