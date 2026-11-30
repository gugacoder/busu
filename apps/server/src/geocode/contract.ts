/**
 * Contrato de `GET /api/geocode`: endereços e lugares de Juiz de Fora para um texto digitado.
 *
 *   GET /api/geocode?q=<texto>&limit=<1..10>
 *
 * - `q`: pelo menos 3 letras ou números, no máximo 80 caracteres;
 * - `limit`: quantas sugestões (padrão 8).
 *
 * Quem responde é o OpenStreetMap, pelo Photon (photon.komoot.io). O servidor manda para lá só o
 * texto digitado, e guarda a resposta por alguns minutos. Erros:
 * - 400: pedido malfeito (`error` diz o quê);
 * - 502: o serviço de endereços falhou; 504: demorou demais; 503: serviço ocupado, ou o servidor
 *   subiu sem ele; 429: pedidos demais da mesma conta.
 */

import type { GeocodeKind } from "../source/photon/contract.ts";

export type { GeocodeKind };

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
