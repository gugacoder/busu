/*
  "Procurar pontos mais longe": até quantos metros da origem o app procura pontos de embarque.
  O mesmo controle no Explorar (o raio mora na URL) e em Meus trajetos (mora no trajeto guardado).
  Regra 7 de docs/08-desenho-explorar.md.
*/
import { Button } from "../components/controls.tsx";
import { DEFAULT_ORIGIN_RADIUS_M, widerOriginRadius } from "./saved.ts";

export interface OriginRadiusProps {
  /** O raio em uso, em metros; null = o trajeto olha só os pontos que a pessoa escolheu ao criá-lo. */
  radiusM: number | null;
  /** O novo raio; null = voltar ao começo (250 m, ou os pontos escolhidos). */
  onChange: (radiusM: number | null) => void;
  /** O trajeto tem pontos escolhidos: voltar ao começo é voltar a eles, e não a 250 m. */
  backToChosen?: boolean;
}

export function OriginRadius({ radiusM, onChange, backToChosen = false }: OriginRadiusProps) {
  const wider = widerOriginRadius(radiusM ?? DEFAULT_ORIGIN_RADIUS_M);
  const widened = radiusM !== null && (backToChosen || radiusM > DEFAULT_ORIGIN_RADIUS_M);
  return (
    <div class="raio" role="group" aria-label="Até onde procurar pontos de embarque">
      <p class="raio-t" role="status">
        {radiusM === null ? (
          "Procurando só nos pontos de embarque escolhidos."
        ) : (
          <>
            Procurando pontos de embarque a até <b>{radiusM} m</b> da origem.
          </>
        )}
        {wider === null && " É o mais longe que eu procuro."}
      </p>
      {wider !== null && <Button onClick={() => onChange(wider)}>Procurar pontos mais longe (até {wider} m)</Button>}
      {widened && <Button onClick={() => onChange(null)}>{backToChosen ? "Voltar aos pontos escolhidos" : `Voltar a ${DEFAULT_ORIGIN_RADIUS_M} m`}</Button>}
    </div>
  );
}
