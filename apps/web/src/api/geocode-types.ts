/*
  Tipos da rota de endereços (`GET /api/geocode`).
  COPIADOS de apps/server/src/geocode/contract.ts (o contrato). Não edite aqui: mude lá e copie de novo.
*/

/**
 * - `street`: uma rua inteira (a coordenada é o meio dela; a altura se ajusta no mapa);
 * - `address`: um número numa rua;
 * - `place`: um lugar com nome (rodoviária, hospital, praça);
 * - `neighborhood`: um bairro ou povoado.
 */
export type GeocodeKind = "street" | "address" | "place" | "neighborhood";

export interface GeocodeErrorResponse {
  error: string;
}

export interface GeocodeResultDto {
  /** `street` = a rua inteira (a coordenada é o meio dela); os outros são um ponto certo. */
  kind: GeocodeKind;
  /** O nome para mostrar. */
  title: string;
  /** O tipo e o bairro: "rua · Centro", "terminal de ônibus · Rua Raul Soares · Centro". */
  subtitle: string;
  lat: number;
  lng: number;
}

export interface GeocodeResponse {
  query: string;
  results: GeocodeResultDto[];
}
