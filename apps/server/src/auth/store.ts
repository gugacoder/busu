/** Onde o login e os dados de conta são guardados: documentos JSON por nome. O de disco fica em file-store.ts. */

export interface DocStore {
  /** `undefined` quando o documento não existe (ou está estragado). */
  read(name: string): Promise<unknown>;
  /**
   * Como `read`, mas só devolve `undefined` se o documento não existe: se existe e não dá para ler, lança.
   * Para o que não pode virar "vazio" por engano (acessos e sessões).
   */
  readStrict(name: string): Promise<unknown>;
  /**
   * Grava o documento inteiro; quem implementa garante que uma queda no meio não deixa arquivo pela metade.
   * Só termina com tudo no disco. Pode lançar `StorageFullError`; com `force`, o teto não recusa a gravação
   * (para o que tira acesso: precisa funcionar sempre).
   */
  write(name: string, value: unknown, options?: { force?: boolean }): Promise<void>;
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
  const read = async (name: string) => {
    const text = docs.get(name);
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  };
  return {
    docs,
    read,
    readStrict: read,
    async write(name, value) {
      docs.set(name, JSON.stringify(value));
    },
  };
}
