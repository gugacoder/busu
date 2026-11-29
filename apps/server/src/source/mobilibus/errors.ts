export type MobilibusErrorKind =
  /** Falha de rede (sem resposta). */
  | "network"
  /** A base não respondeu dentro do tempo limite. */
  | "timeout"
  /** A base respondeu com status diferente de 2xx. */
  | "http"
  /** A resposta veio, mas não tem o formato esperado. */
  | "invalid-response";

export class MobilibusError extends Error {
  readonly kind: MobilibusErrorKind;
  readonly endpoint: string;
  readonly status: number | undefined;

  constructor(
    kind: MobilibusErrorKind,
    endpoint: string,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(`Mobilibus ${endpoint}: ${message}`, { cause: options?.cause });
    this.name = "MobilibusError";
    this.kind = kind;
    this.endpoint = endpoint;
    this.status = options?.status;
  }
}

export function isMobilibusError(value: unknown): value is MobilibusError {
  return value instanceof MobilibusError;
}
