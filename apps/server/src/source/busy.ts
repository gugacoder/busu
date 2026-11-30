/** A fonte externa está ocupada: o pedido não chegou a ter resposta dela (não é falha da fonte). */
export type SourceBusyReason =
  /** As vagas da fonte acabaram. */
  | "full"
  /** O prazo de quem esperava venceu (ou todos desistiram antes de a chamada começar). */
  | "deadline";

export class SourceBusyError extends Error {
  readonly reason: SourceBusyReason;

  constructor(reason: SourceBusyReason) {
    super(reason === "full" ? "fonte ocupada: sem vaga" : "fonte ocupada: o prazo da espera venceu");
    this.name = "SourceBusyError";
    this.reason = reason;
  }
}

export function isSourceBusy(value: unknown): value is SourceBusyError {
  return value instanceof SourceBusyError;
}

/** Roda `work` com um sinal que aborta depois de `ms` (`Infinity`: nunca). */
export async function withDeadline<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = Number.isFinite(ms) ? setTimeout(() => controller.abort(), ms) : undefined;
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
