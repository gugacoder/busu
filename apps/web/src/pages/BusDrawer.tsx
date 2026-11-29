/*
  A gaveta de detalhe de uma linha (celular: sobe de baixo). Desenho em docs/06-desenho-meus-trajetos.md.
  Quem abre e fecha é a URL (/?t=<trajeto>&linha=<número>); este componente só desenha e avisa.
  Nos tamanhos maiores ela vira painel lateral: passo futuro, não desenhado aqui.
*/
import { useEffect, useRef } from "preact/hooks";
import { Badge } from "../components/bus.tsx";
import { Button } from "../components/controls.tsx";
import type { JourneyState } from "../journeys/controller.ts";
import type { SavedJourney } from "../journeys/saved.ts";
import { ageWords, buildJourneyView, type BusView, clockHM, isExpired, stopsWords } from "../journeys/view.ts";

/** Quantos pontos a fila desenha um a um; acima disso, resume o meio. */
const QUEUE_MAX = 8;

/**
 * A fila de pontos entre o ônibus e a pessoa, esquemática: o contrato não traz a lista de pontos,
 * só quantos faltam. Por isso não há nomes: só os N pontos, o ônibus numa ponta e "você" na outra.
 */
function Queue({ bus }: { bus: BusView }) {
  if (bus.stopsAway === null) return null;
  const between = Math.max(0, bus.stopsAway - 1); // pontos no meio; o último ponto é o seu
  const old = bus.state !== "live";
  const dots = (n: number) => Array.from({ length: n }, (_, i) => <i class="fila-p" key={i} />);
  return (
    <div class="fila" role="img" aria-label={`ônibus ${stopsWords(bus.stopsAway, bus.atOrPastBoarding)} do seu ponto`}>
      <span class={old ? "fila-bus old" : "fila-bus"}>ônibus</span>
      <span class="fila-l">
        {between <= QUEUE_MAX ? (
          dots(between)
        ) : (
          <>
            {dots(3)}
            <em>{between - 5} pontos</em>
            {dots(2)}
          </>
        )}
      </span>
      <span class="fila-me">você</span>
    </div>
  );
}

function Times({ title, buses }: { title: string; buses: BusView[] }) {
  if (buses.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul class="tg">
        {buses.map((b) => (
          <li key={b.key} class={b.state === "table" ? "t" : b.state === "live" ? "l" : "o"}>
            {b.clock}
            <span class="sr-only">{b.state === "table" ? " (só tabela)" : b.state === "live" ? " (de verdade)" : " (dado antigo)"}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function BusDrawer({
  journey,
  line,
  state,
  now,
  online,
  onClose,
  onToggleMine,
  embedded = false,
}: {
  journey: SavedJourney;
  line: string;
  state: JourneyState;
  now: number;
  online: boolean;
  onClose: () => void;
  /** Sem isto (Explorar), a gaveta não oferece "é uma das minhas linhas". */
  onToggleMine?: (line: string) => void;
  /** Na vitrine: fica no fluxo e não toma o foco. */
  embedded?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // foco preso na gaveta enquanto aberta; Esc fecha; ao fechar, o foco volta para onde estava
  useEffect(() => {
    if (embedded) return;
    const el = panel.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLElement>("[data-close]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(el.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // depois que a gaveta sai da página, o foco volta para a linha que a abriu
      queueMicrotask(() => {
        if (before && document.contains(before)) before.focus();
      });
    };
  }, [embedded]);

  const data = state.data !== null && !isExpired(state.data, now) ? state.data : null;
  const view = data ? buildJourneyView(data, journey, now) : null;
  const info = view?.lines.find((l) => l.line === line) ?? null;
  const mine = journey.myLines.includes(line);
  const bus = info?.next ?? null;
  const real = bus !== null && bus.state !== "table" && bus.stopsAway !== null && bus.gpsClock !== null && bus.gpsAgeS !== null;
  const today = info ? info.departures.filter((b) => !b.tomorrow) : [];
  const tomorrow = info ? info.departures.filter((b) => b.tomorrow) : [];
  const hour = bus ? (bus.tomorrow ? `amanhã ${bus.clock}` : bus.clock) : "";

  return (
    <>
      {!embedded && <div class="drw-back" onClick={onClose} />}
      <div
        class={embedded ? "drw embedded" : "drw"}
        role="dialog"
        aria-modal={embedded ? undefined : "true"}
        aria-labelledby="drw-title"
        ref={panel}
      >
        <div class="drw-grab" aria-hidden="true" />
        <div class="drw-head">
          <div>
            <h2 id="drw-title">
              <span class="num">{line}</span> {info?.routeName ?? "linha"}
            </h2>
            <small>{onToggleMine ? `no trajeto ${journey.nickname}` : journey.nickname}</small>
          </div>
          <Button inline data-close onClick={onClose}>
            Fechar
          </Button>
        </div>

        {!online && data && (
          <p class="mt-note">Sem rede: isto é o que eu sabia às {clockHM(Date.parse(data.generatedAt))}.</p>
        )}

        {!info && (
          <p class="drw-p">
            {state.loading && !data
              ? "Buscando os ônibus deste trajeto…"
              : "Não tenho dado desta linha neste trajeto agora."}
          </p>
        )}

        {info && (
          <>
            <p class="drw-p">
              embarca em <b>{bus?.boardingName ?? info.boardingName}</b>
              {bus && bus.dropName !== null && bus.dropDistanceM !== null && (
                <>
                  <br />
                  desce em <b>{bus.dropName}</b>, a {bus.dropDistanceM}&nbsp;m do destino
                </>
              )}
            </p>

            {bus && real && (
              <div class={bus.state === "live" ? "drw-now live" : "drw-now old"}>
                {bus.state !== "gone" && <Queue bus={bus} />}
                <p>
                  {bus.state === "live" && (
                    <>
                      <Badge kind="live" /> <b>{stopsWords(bus.stopsAway!, bus.atOrPastBoarding)}</b> · visto{" "}
                      {ageWords(bus.gpsAgeS!)} · previsão {hour} <span class="may">pode errar</span>
                    </>
                  )}
                  {bus.state === "old" && (
                    <>
                      <Badge kind="old" /> <b>estava {stopsWords(bus.stopsAway!, bus.atOrPastBoarding)}</b> às{" "}
                      {bus.gpsClock} · previsão {hour} <span class="may">pode errar</span>
                    </>
                  )}
                  {bus.state === "gone" && (
                    <>
                      <Badge kind="tab">sem sinal</Badge> o ônibus não é visto desde {bus.gpsClock} · previsão {hour}
                    </>
                  )}
                </p>
              </div>
            )}
            {bus && !real && (
              <p class="drw-now tab">
                <Badge kind="tab" /> Nenhum ônibus de verdade nesta linha agora: o próximo, <b>{hour}</b>, é horário de
                tabela.
              </p>
            )}
            {!bus && <p class="drw-p">Nenhuma passagem conhecida hoje nem amanhã.</p>}

            <Times title="Hoje neste ponto" buses={today} />
            <Times title="Amanhã" buses={tomorrow} />
            {(today.length > 0 || tomorrow.length > 0) && (
              <p class="drw-leg">
                <span class="tg-k l" /> de verdade <span class="tg-k t" /> só tabela
                {tomorrow.length > 0 && " · de amanhã a base só manda uma parte"}
              </p>
            )}

            {info.variants.length > 1 && (
              <>
                <h3>Variantes desta linha</h3>
                <ul class="drw-var">
                  {info.variants.map((v) => (
                    <li key={v.headsign + v.dropName}>
                      <small class="dado">{v.headsign}</small> desce em {v.dropName}, a {v.dropDistanceM}&nbsp;m
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}

        {onToggleMine && (
          <Button aria-pressed={mine} onClick={() => onToggleMine(line)} hint={mine ? "toque para desmarcar" : 'tira o "+ nova"'}>
            {mine ? "★ É uma das minhas linhas" : "☆ Marcar como minha linha"}
          </Button>
        )}
      </div>
    </>
  );
}
