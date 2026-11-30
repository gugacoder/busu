/**
 * Cota de janela fixa por chave, em memória. Conferir (`wait`) e gastar (`take`) são separados, para
 * conferir várias cotas e só então gastar todas juntas, sem `await` no meio.
 * Cheio: saem as chaves vencidas; se não houver, chaves novas são recusadas. Uma chave ativa nunca é
 * descartada (encher o mapa não zera o limite de ninguém).
 */

export interface Quota {
  /** 0 se ainda cabe mais um para a chave; senão, em quantos segundos tentar de novo. Não gasta nada. */
  wait(key: string): number;
  /** Gasta um. Chame só depois de `wait(key) === 0`, sem `await` entre os dois. */
  take(key: string): void;
  readonly size: number;
}

export const MAX_QUOTA_KEYS = 10_000;

export function createQuota(options: { limit: number; windowMs: number; now: () => number; maxKeys?: number }): Quota {
  const { limit, windowMs, now } = options;
  const maxKeys = options.maxKeys ?? MAX_QUOTA_KEYS;
  // a ordem do Map é a ordem de início da janela: as vencidas ficam sempre na frente
  const hits = new Map<string, { start: number; count: number }>();
  const secondsLeft = (start: number, t: number) => Math.max(1, Math.ceil((start + windowMs - t) / 1000));

  function dropExpired(t: number): void {
    for (const [key, entry] of hits) {
      if (t - entry.start < windowMs) break;
      hits.delete(key);
    }
  }

  return {
    wait(key) {
      const t = now();
      dropExpired(t);
      const entry = hits.get(key);
      if (entry) return entry.count >= limit ? secondsLeft(entry.start, t) : 0;
      if (hits.size < maxKeys) return 0;
      const oldest = hits.values().next().value;
      return oldest ? secondsLeft(oldest.start, t) : 1;
    },
    take(key) {
      const entry = hits.get(key);
      if (entry) entry.count += 1;
      else hits.set(key, { start: now(), count: 1 });
    },
    get size() {
      return hits.size;
    },
  };
}
