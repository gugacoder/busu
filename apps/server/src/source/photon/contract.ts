/** Contrato do NOSSO app para um lugar achado pelo endereço. O resto do app só conhece estes tipos. */

/**
 * - `street`: uma rua inteira (a coordenada é o meio dela; a altura se ajusta no mapa);
 * - `address`: um número numa rua;
 * - `place`: um lugar com nome (rodoviária, hospital, praça);
 * - `neighborhood`: um bairro ou povoado.
 */
export type GeocodeKind = "street" | "address" | "place" | "neighborhood";

export interface GeocodePlace {
  kind: GeocodeKind;
  /** O nome para mostrar ("Rua Halfeld", "Rodoviária de Juiz de Fora - Miguel Mansur"). */
  title: string;
  /** O tipo e o bairro ("rua · Centro"): é o que separa ruas de mesmo nome. */
  subtitle: string;
  lat: number;
  lng: number;
}
