export type PhotonErrorKind =
  /** Falha de rede (sem resposta). */
  | "network"
  /** O serviço não respondeu dentro do tempo limite. */
  | "timeout"
  /** O serviço respondeu com status diferente de 2xx. */
  | "http"
  /** A resposta veio, mas não tem o formato esperado. */
  | "invalid-response";

export class PhotonError extends Error {
  readonly kind: PhotonErrorKind;
  readonly status: number | undefined;

  constructor(kind: PhotonErrorKind, message: string, options?: { status?: number; cause?: unknown }) {
    super(`Photon: ${message}`, { cause: options?.cause });
    this.name = "PhotonError";
    this.kind = kind;
    this.status = options?.status;
  }
}

export function isPhotonError(value: unknown): value is PhotonError {
  return value instanceof PhotonError;
}
