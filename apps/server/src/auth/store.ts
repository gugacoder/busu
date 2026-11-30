/** Onde o login e os dados de conta são guardados: documentos JSON por nome. O de disco fica em file-store.ts. */

export interface DocStore {
  /** `undefined` quando o documento não existe (ou está estragado). */
  read(name: string): Promise<unknown>;
  /**
   * Grava o documento inteiro; quem implementa garante que uma queda no meio não deixa arquivo pela metade.
   * Pode lançar `StorageFullError`.
   */
  write(name: string, value: unknown): Promise<void>;
}

/** Guardar isto passaria do espaço reservado aos dados. O que já estava guardado continua como estava. */
export class StorageFullError extends Error {
  constructor() {
    super("o espaço reservado aos dados acabou");
    this.name = "StorageFullError";
  }
}

/** Em memória: testes, e servidor sem disco. */
export function createMemoryDocStore(): DocStore & { docs: Map<string, string> } {
  const docs = new Map<string, string>();
  return {
    docs,
    async read(name) {
      const text = docs.get(name);
      return text === undefined ? undefined : (JSON.parse(text) as unknown);
    },
    async write(name, value) {
      docs.set(name, JSON.stringify(value));
    },
  };
}
