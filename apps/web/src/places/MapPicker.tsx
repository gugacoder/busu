/*
  Apontar um lugar no mapa: tela cheia, um pino que se põe com um toque e se arrasta, e os pontos
  de ônibus em volta dele. O Leaflet só é baixado quando esta tela abre (import dinâmico).
  O voltar do aparelho fecha o mapa (ele ocupa uma entrada do histórico enquanto está aberto).
*/
import { useEffect, useRef, useState } from "preact/hooks";
import { stopsNearUrl, useRemote } from "../api/places.ts";
import type { StopsNearResponse } from "../api/places-types.ts";
import { Banner, Button } from "../components/controls.tsx";
import { useSheetFocus } from "../components/sheet.tsx";
import { formatDistance, type LatLng } from "../journeys/geo.ts";
import { useOnline } from "../net/useOnline.ts";
import type { PinMap } from "./leaflet-map.ts";

/** O centro de Juiz de Fora (o calçadão da Rua Halfeld), para quando ainda não há lugar escolhido. */
export const JF_CENTER: LatLng = { lat: -21.7609, lng: -43.3496 };
const CITY_ZOOM = 13;
const STREET_ZOOM = 17;
/** Quanto o pino precisa ficar parado antes de eu procurar os pontos de ônibus em volta. */
const STOPS_DELAY_MS = 400;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Enquanto a tela existe, ela ocupa uma entrada do histórico: o voltar do aparelho a fecha.
 * Devolve a função de sair, que é o próprio voltar (quem fecha de fato é `onLeave`).
 */
function useHistoryLayer(onLeave: () => void): () => void {
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  useEffect(() => {
    window.history.pushState(window.history.state, "");
    const onPop = () => leaveRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return () => window.history.back();
}

export interface MapPickerProps {
  /** O que está sendo apontado ("De onde", "Para onde"). */
  label: string;
  /** O lugar atual, se houver: o mapa abre nele, com o pino. */
  initial: LatLng | null;
  /** O raio em que o app procura os pontos de ônibus em volta deste lugar. */
  radiusM: number;
  onConfirm: (at: LatLng) => void;
  onClose: () => void;
}

export function MapPicker({ label, initial, radiusM, onConfirm, onClose }: MapPickerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<PinMap | null>(null);
  const chosen = useRef<LatLng | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [pin, setPin] = useState<LatLng | null>(initial);
  const [settled, setSettled] = useState<LatLng | null>(initial);
  const online = useOnline();

  const leave = useHistoryLayer(() => {
    if (chosen.current) onConfirm(chosen.current);
    else onClose();
  });
  useSheetFocus(panel, leave);

  useEffect(() => {
    let alive = true;
    let created: PinMap | null = null;
    setStatus("loading");
    import("./leaflet-map.ts").then(
      (leaflet) => {
        if (!alive || !host.current) return;
        created = leaflet.createPinMap(host.current, {
          center: initial ?? JF_CENTER,
          zoom: initial ? STREET_ZOOM : CITY_ZOOM,
          pin: initial,
          radiusM,
          onPin: (at) => setPin({ lat: round6(at.lat), lng: round6(at.lng) }),
        });
        map.current = created;
        setStatus("ready");
      },
      () => {
        if (alive) setStatus("failed");
      },
    );
    return () => {
      alive = false;
      created?.destroy();
      map.current = null;
    };
  }, [attempt]);

  // os pontos de ônibus em volta só são pedidos quando o pino para
  useEffect(() => {
    if (pin === settled) return;
    const id = setTimeout(() => setSettled(pin), STOPS_DELAY_MS);
    return () => clearTimeout(id);
  }, [pin, settled]);
  const stops = useRemote<StopsNearResponse>(settled && online ? stopsNearUrl(settled, radiusM) : null);
  const found = stops.data?.stops ?? null;
  useEffect(() => {
    if (status === "ready") map.current?.setStops(found ?? []);
  }, [status, found]);

  const around = `a até ${formatDistance(radiusM)} do pino`;
  const hint = !online
    ? "Sem rede: o mapa e os pontos de ônibus vêm da internet e podem não aparecer."
    : !pin
      ? "Toque no mapa onde fica o lugar. Depois dá para arrastar o pino."
      : stops.failure
        ? "Não consegui ver os pontos de ônibus em volta. O pino vale do mesmo jeito."
        : found === null
          ? "Procurando os pontos de ônibus em volta…"
          : found.length === 0
            ? `Nenhum ponto de ônibus ${around}. Tente mais perto de uma rua onde passa ônibus.`
            : `${found.length === 1 ? "1 ponto de ônibus" : `${found.length} pontos de ônibus`} ${around} (as bolinhas). Arraste o pino para ajustar.`;

  return (
    <div class="mapp" role="dialog" aria-modal="true" aria-labelledby="mapp-title" ref={panel}>
      <div class="mapp-head">
        <h2 id="mapp-title">{label}: aponte no mapa</h2>
        <Button inline data-close onClick={leave}>
          Fechar
        </Button>
      </div>
      <div class="mapp-body">
        {/* o mapa é sempre claro (os tiles são claros): o que se desenha sobre ele usa as cores do tema claro */}
        <div class="mapp-map" data-theme="light" ref={host} />
        {status === "loading" && (
          <p class="mapp-over" role="status">
            Abrindo o mapa…
          </p>
        )}
        {status === "failed" && (
          <div class="mapp-over">
            <Banner kind="error" title="Não consegui abrir o mapa." action={{ label: "Tentar de novo", onClick: () => setAttempt((n) => n + 1) }}>
              {online ? "O mapa vem da internet, do OpenStreetMap." : "Você está sem rede, e o mapa vem da internet."}
            </Banner>
          </div>
        )}
      </div>
      <div class="mapp-foot">
        <p class="mapp-hint" role="status">
          {hint}
        </p>
        <Button
          variant="primary"
          disabled={!pin}
          onClick={() => {
            chosen.current = pin;
            leave();
          }}
        >
          Usar este lugar
        </Button>
      </div>
    </div>
  );
}
