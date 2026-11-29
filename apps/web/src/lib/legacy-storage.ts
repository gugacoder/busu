/*
  Migração das chaves de localStorage do nome antigo do app ("onibus-jf:") para "busu:".
  Roda uma vez na inicialização, antes de qualquer leitura. Idempotente: para cada chave antiga,
  se a nova não existe copia o valor e remove a antiga; se a nova já existe, não mexe em nenhuma
  das duas (nunca perde dado guardado).
*/

export const LEGACY_PREFIX = "onibus-jf:";
export const CURRENT_PREFIX = "busu:";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Devolve quantas chaves foram migradas. Nunca lança (storage bloqueado = nada a fazer). */
export function migrateLegacyStorage(storage?: Store): number {
  let moved = 0;
  try {
    const s = storage ?? localStorage;
    const legacy: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k !== null && k.startsWith(LEGACY_PREFIX)) legacy.push(k);
    }
    for (const oldKey of legacy) {
      const newKey = CURRENT_PREFIX + oldKey.slice(LEGACY_PREFIX.length);
      if (s.getItem(newKey) !== null) continue;
      const value = s.getItem(oldKey);
      if (value === null) continue;
      s.setItem(newKey, value);
      s.removeItem(oldKey);
      moved++;
    }
  } catch {
    // modo privado ou storage bloqueado
  }
  return moved;
}
