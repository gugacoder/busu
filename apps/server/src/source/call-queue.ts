/**
 * A fila de uma fonte externa: uma chamada por vez, com pausa entre elas e um teto de chamadas
 * pendentes (esperando + em execução). Sem vaga, recusa na hora. Quem desiste (sinal abortado) antes
 * de a chamada começar sai da fila; a que já começou vai até o fim.
 */

import { SourceBusyError } from "./busy.ts";

export const DEFAULT_MAX_PENDING = 10;

export interface CallQueue {
  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>;
}

export function createCallQueue(options: {
  minPauseMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  maxPending?: number;
}): CallQueue {
  const { minPauseMs, now, sleep } = options;
  const maxPending = options.maxPending ?? DEFAULT_MAX_PENDING;
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;
  let pumping = false;
  let lastFinishedAt: number | undefined;

  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    while (waiting.length > 0) {
      if (lastFinishedAt !== undefined) {
        const wait = lastFinishedAt + minPauseMs - now();
        if (wait > 0) await sleep(wait);
      }
      // só aqui a chamada começa: durante a pausa ainda dá para desistir
      const start = waiting.shift();
      if (!start) break;
      running = 1;
      await start(); // nunca lança: entrega o erro a quem pediu
    }
    pumping = false;
  }

  return {
    run<T>(task: () => Promise<T>, signal?: AbortSignal) {
      return new Promise<T>((resolve, reject) => {
        if (signal?.aborted) return reject(new SourceBusyError("deadline"));
        if (waiting.length + running >= maxPending) return reject(new SourceBusyError("full"));
        const giveUp = () => {
          const at = waiting.indexOf(start);
          if (at < 0) return;
          waiting.splice(at, 1);
          reject(new SourceBusyError("deadline"));
        };
        const start = async () => {
          signal?.removeEventListener("abort", giveUp);
          // a vaga é liberada antes de quem pediu saber o resultado
          const finish = () => {
            running = 0;
            lastFinishedAt = now();
          };
          try {
            const value = await task();
            finish();
            resolve(value);
          } catch (error) {
            finish();
            reject(error);
          }
        };
        signal?.addEventListener("abort", giveUp, { once: true });
        waiting.push(start);
        void pump();
      });
    },
  };
}
