/** Uma vaga por dono (conta, ou o segundo plano): quem não tem vaga espera a sua vez, até o sinal abortar. */

import { SourceBusyError } from "./busy.ts";

export interface OwnerSlots {
  /** Devolve a função que libera a vaga (chamar mais de uma vez não faz mal). */
  acquire(owner: string, signal?: AbortSignal): Promise<() => void>;
}

export function createOwnerSlots(): OwnerSlots {
  /** Dono com a vaga tomada -> quem espera por ela. Só existe enquanto a vaga está em uso. */
  const queues = new Map<string, (() => void)[]>();

  function releaser(owner: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = queues.get(owner)?.shift();
      if (next) next();
      else queues.delete(owner);
    };
  }

  return {
    acquire(owner, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new SourceBusyError("deadline"));
        const queue = queues.get(owner);
        if (!queue) {
          queues.set(owner, []);
          return resolve(releaser(owner));
        }
        const giveUp = () => {
          const at = queue.indexOf(take);
          if (at < 0) return;
          queue.splice(at, 1);
          reject(new SourceBusyError("deadline"));
        };
        const take = () => {
          signal?.removeEventListener("abort", giveUp);
          resolve(releaser(owner));
        };
        signal?.addEventListener("abort", giveUp, { once: true });
        queue.push(take);
      });
    },
  };
}
