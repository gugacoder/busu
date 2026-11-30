/*
  Meus trajetos (rota "/"). O desenho está em docs/06-desenho-meus-trajetos.md.
  MyRoutesView só desenha (é o que a vitrine mostra, com dado de exemplo);
  MyRoutesPage liga o desenho ao armazenamento, à URL, à API, à localização e ao relógio.
*/
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JourneyFailure } from "../api/journeys.ts";
import { Badge, BusRow } from "../components/bus.tsx";
import { Banner, Button, Loading, Segmented } from "../components/controls.tsx";
import { SlidersIcon } from "../components/icons.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { EMPTY_STATE, type JourneyState, type JourneyStates, useJourneysData } from "../journeys/controller.ts";
import { distanceM, formatDistance, type LocationStatus, requestLocation, useLocation } from "../journeys/geo.ts";
import { OriginRadius } from "../journeys/OriginRadius.tsx";
import { DEFAULT_ORIGIN_RADIUS_M, readJourneys, saveJourneys, type SavedJourney } from "../journeys/saved.ts";
import {
  AT_STOP_RADIUS_M,
  ageWords,
  buildJourneyView,
  type BusView,
  clockHM,
  clockHMS,
  type Highlight,
  isExpired,
  type JourneyView,
  type LineView,
  stopsWords,
} from "../journeys/view.ts";
import { useOnline } from "../net/useOnline.ts";
import { Link, setQueryParam, useQueryParam } from "../router/router.tsx";
import { BusDrawer } from "./BusDrawer.tsx";
import { EditJourney } from "./EditJourney.tsx";

/** Até quantas linhas o trajeto mostra de uma vez; acima disso, "ver as outras N". */
export const SHOWN_LINES = 5;

/* ---------- uma linha de ônibus ---------- */

/** "desce em Av. Rio Branco 2004, a 270 m" (com espaços que não quebram: o "m" não fica sozinho). */
export function dropText(bus: BusView): string | undefined {
  if (bus.dropName === null || bus.dropDistanceM === null) return undefined;
  // o destino guardado pode ser o próprio ponto de descida: "a 0 m" não diz nada
  if (bus.dropDistanceM < 30) return `desce em ${bus.dropName}, no destino`;
  return `desce em ${bus.dropName}, a ${bus.dropDistanceM} m`;
}

/**
 * Uma linha que serve ao trajeto: a próxima passagem dela em destaque e a seguinte, pequena.
 * `plainTomorrow`: o trajeto inteiro já é de amanhã (há um aviso em cima), então a hora vai sem "amanhã".
 */
export function BusLine({
  line,
  highlight,
  plainTomorrow = false,
  tag,
}: {
  line: LineView;
  highlight: Highlight;
  plainTomorrow?: boolean;
  /** Marca curta junto do nome da linha (no Explorar: "embarque B"). */
  tag?: string;
}) {
  const common = { line: line.line, isNew: line.isNew, direction: line.routeName, ...(tag ? { tag } : {}) };
  const bus = line.next;
  if (bus === null) {
    return <BusRow kind="tab" {...common} value="sem horário" longValue sub="nenhuma passagem conhecida hoje nem amanhã" />;
  }
  const hourOf = (b: BusView) => (b.tomorrow && !plainTomorrow ? `amanhã ${b.clock}` : b.clock);
  const d = dropText(bus);
  const extra = {
    ...(d === undefined ? {} : { drop: d }),
    ...(line.following ? { after: `depois ${hourOf(line.following)}` } : {}),
  };
  const hour = hourOf(bus);
  const long = bus.tomorrow && !plainTomorrow;

  if (bus.state === "table" || bus.stopsAway === null || bus.gpsAgeS === null || bus.gpsClock === null) {
    // tabela: sempre a hora, nunca pontos. De amanhã: sem o rótulo, para "amanhã 05:18" caber numa linha.
    if (long) return <BusRow kind="tab" {...common} {...extra} value={hour} longValue />;
    return <BusRow kind="tab" {...common} {...extra} label="tabela" value={hour} />;
  }

  const stops = stopsWords(bus.stopsAway, bus.atOrPastBoarding);
  if (bus.state === "gone") {
    // o ônibus sumiu: sobra a hora, sem selo de verdade
    return (
      <BusRow
        kind="tab"
        {...common}
        {...extra}
        label="previsão"
        value={hour}
        badge="sem sinal"
        sub={`o ônibus não é visto desde ${bus.gpsClock}`}
      />
    );
  }
  if (bus.state === "old") {
    // dado que envelheceu: o verbo vai para o passado
    return (
      <BusRow
        kind="old"
        {...common}
        {...extra}
        value={`estava ${stops}`}
        longValue
        sub={`visto às ${bus.gpsClock} · previsão ${hour}`}
        mayErr
      />
    );
  }
  const seen = `visto ${ageWords(bus.gpsAgeS)}`;
  if (highlight === "at") {
    return (
      <BusRow
        kind="live"
        {...common}
        {...extra}
        value={stops}
        sub={
          <>
            previsão {hour} <span class="may">pode errar</span> · {seen}
          </>
        }
      />
    );
  }
  return <BusRow kind="live" {...common} {...extra} label="previsão" value={hour} sub={`${stops} · ${seen}`} mayErr />;
}

/* ---------- o trajeto em destaque ---------- */

function failureText(f: JourneyFailure): { title: string; text: string } {
  if (f.reason === "request") {
    return { title: "O servidor do app recusou este trajeto.", text: f.message ?? "O pedido saiu errado." };
  }
  if (f.reason === "busy") return { title: f.message ?? "O servidor do app está ocupado.", text: "" };
  if (f.reason === "timeout") return { title: "O servidor do app demorou demais para responder.", text: "" };
  if (f.reason === "server") {
    const gateway = f.status === 502 || f.status === 504;
    return {
      title: "O servidor do app respondeu com erro.",
      text: gateway ? "Pode ser que ele não tenha conseguido falar com a base da cidade." : "",
    };
  }
  return { title: "Não consegui falar com o servidor do app.", text: "Pode ser a sua rede ou o servidor." };
}

/** O rodapé só diz o que é do trajeto inteiro. */
function Footer({ view }: { view: JourneyView }) {
  if (view.endedToday || view.lastToday === null) return null;
  return (
    <p class="tfoot">
      último de hoje:{" "}
      <b>
        {view.lastToday.line} {view.lastToday.clock}
      </b>
    </p>
  );
}

const tagOf = (tag: string | undefined) => (tag === undefined ? {} : { tag });

/** Os dados de um trajeto que ainda valem (resposta guardada velha demais não conta). */
export function usableData(state: JourneyState, now: number) {
  return state.data !== null && !isExpired(state.data, now) ? state.data : null;
}

export function JourneyPanel({
  journey,
  state,
  now,
  highlight,
  online,
  onRetry,
  onOpenLine,
  onEdit,
  onOriginRadius,
}: {
  journey: SavedJourney;
  state: JourneyState;
  now: number;
  highlight: Highlight;
  online: boolean;
  onRetry: () => void;
  onOpenLine: (line: string) => void;
  onEdit: () => void;
  /** Amplia (ou desfaz) o raio em que a origem procura pontos; null = voltar ao começo. */
  onOriginRadius?: (radiusM: number | null) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const data = usableData(state, now);
  const view = data ? buildJourneyView(data, journey, now) : null;
  const knewAt = data ? clockHM(Date.parse(data.generatedAt)) : null;
  const fail = online ? state.failure : null;
  const baseFailed = data !== null && (data.freshness.anyStale || data.completeness.failedStops.length > 0);
  const lines = view?.lines ?? [];
  const shown = showAll ? lines : lines.slice(0, SHOWN_LINES);
  const hidden = lines.length - shown.length;
  // origem que é um lugar, com mais de um ponto de embarque: cada linha diz a que distância se embarca
  const byPlace = journey.originRadiusM !== undefined || journey.origin.stopIds.length === 0;
  const used = data?.boarding.used ?? [];
  const boardingTag = (line: LineView): string | undefined => {
    if (!byPlace || used.length < 2) return undefined;
    const stopId = line.next?.boardingStopId;
    const d = used.find((u) => u.stopId === stopId)?.distanceFromOriginM;
    return d === null || d === undefined ? undefined : `embarque a ${formatDistance(d)}`;
  };
  // sem raio guardado: os pontos escolhidos (null) ou, sem nenhum, os 250 m de sempre
  const originRadius = journey.originRadiusM ?? (journey.origin.stopIds.length > 0 ? null : DEFAULT_ORIGIN_RADIUS_M);

  return (
    <section class="trj" aria-labelledby={`trj-${journey.id}`}>
      <div class="trh with-edit">
        <div>
          <h2 id={`trj-${journey.id}`}>{journey.nickname}</h2>
          <small>
            {journey.origin.name} → {journey.destination.name}
          </small>
        </div>
        <Button inline aria-haspopup="dialog" aria-label={`Editar o trajeto ${journey.nickname}`} onClick={onEdit}>
          Editar
        </Button>
      </div>

      {fail && (
        <Banner kind="error" title={failureText(fail).title} action={{ label: "Tentar de novo", onClick: onRetry }}>
          {failureText(fail).text}
          {knewAt && ` Abaixo, o que eu sabia às ${knewAt}.`}
        </Banner>
      )}
      {!online && data && <p class="mt-note">Isto é o que eu sabia às {knewAt}, quando ainda havia rede.</p>}
      {!online && !data && (
        <EmptyState title="Nada guardado deste trajeto">Quando a rede voltar, eu busco os ônibus.</EmptyState>
      )}
      {online && baseFailed && (
        <Banner kind="warn" title="A base da cidade não respondeu agora.">
          Parte do que está aqui é dado de reserva.
        </Banner>
      )}
      {online && data && !data.completeness.complete && (
        <Banner kind="info" title="Ainda estou conhecendo as linhas deste lugar.">
          Pode faltar ônibus nesta lista. Continuo tentando sozinho.
        </Banner>
      )}
      {view && view.endedToday && <p class="mt-end">Acabou por hoje. Estes são os primeiros de amanhã.</p>}

      {!data && state.loading && <Loading rows={3} />}
      {shown.length > 0 && (
        <div class="trl">
          {shown.map((line) => (
            <button
              type="button"
              class="busb"
              key={line.line}
              aria-haspopup="dialog"
              title={`Detalhes da linha ${line.line}`}
              onClick={() => onOpenLine(line.line)}
            >
              <BusLine line={line} highlight={highlight} plainTomorrow={view?.endedToday ?? false} {...tagOf(boardingTag(line))} />
            </button>
          ))}
        </div>
      )}
      {hidden > 0 && (
        <Button onClick={() => setShowAll(true)}>
          ver as outras {hidden}
        </Button>
      )}
      {view && lines.length === 0 && data && data.completeness.complete && (
        <EmptyState title="Nenhum ônibus direto">
          Nenhuma linha vai deste ponto ao destino sem troca de ônibus.
        </EmptyState>
      )}
      {view && <Footer view={view} />}
      {online && onOriginRadius && (data || fail) && <OriginRadius radiusM={originRadius} onChange={onOriginRadius} backToChosen={journey.origin.stopIds.length > 0} />}
    </section>
  );
}

/* ---------- os outros trajetos, compactos ---------- */

function OtherJourney({
  journey,
  state,
  now,
  onSelect,
}: {
  journey: SavedJourney;
  state: JourneyState;
  now: number;
  onSelect: (id: string) => void;
}) {
  const data = usableData(state, now);
  const next = data ? buildJourneyView(data, journey, now).lines[0]?.next : undefined;
  return (
    <button type="button" class="trc" onClick={() => onSelect(journey.id)}>
      <span class="g">
        <b>{journey.nickname}</b>
        <small>→ {journey.destination.name}</small>
      </span>
      <span class="r">
        {next ? (
          <>
            <b>
              {next.line} · {next.tomorrow ? "amanhã " : ""}
              {next.clock}
            </b>
            {next.state === "live" ? <Badge kind="live" /> : next.state === "old" ? <Badge kind="old" /> : <Badge kind="tab">tabela</Badge>}
          </>
        ) : (
          <small>{state.loading ? "buscando…" : "sem dado"}</small>
        )}
      </span>
    </button>
  );
}

/* ---------- a tela ---------- */

export interface MyRoutesViewProps {
  journeys: readonly SavedJourney[];
  selectedId: string | null;
  states: JourneyStates;
  now: number;
  online: boolean;
  highlight: Highlight;
  /** O motivo do destaque, dito no botão ativo. */
  highlightHint: string;
  location: LocationStatus;
  onHighlight: (h: Highlight) => void;
  onAskLocation: () => void;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  /** A linha com a gaveta de detalhe aberta (da URL), ou null. */
  openLine?: string | null;
  onOpenLine?: (line: string) => void;
  onCloseLine?: () => void;
  /** Liga ou desliga "é uma das minhas linhas" no trajeto em destaque. */
  onToggleMine?: (line: string) => void;
  /** A gaveta de editar o trajeto em destaque está aberta. */
  editing?: boolean;
  onEdit?: () => void;
  onCloseEdit?: () => void;
  onRename?: (nickname: string) => void;
  onRemove?: () => void;
  /** "Procurar pontos mais longe" no trajeto em destaque: o novo raio da origem, ou null para voltar ao começo. */
  onOriginRadius?: (radiusM: number | null) => void;
  /** Frase curta depois de um toque em Atualizar que não pôde sair. */
  refreshNote?: string | null;
  /** Na vitrine: a barra de atualizar e a gaveta ficam no fluxo, em vez de presas à janela. */
  embedded?: boolean;
}

const LOCATION_INVITE: Record<Exclude<LocationStatus, "on">, { text: string; button: string | null }> = {
  idle: { text: "Com a sua localização, a tela troca sozinha entre a hora e os pontos.", button: "Usar minha localização" },
  asking: { text: "Procurando onde você está…", button: null },
  denied: { text: "A localização está bloqueada para este app. Troque o destaque à mão, aqui em cima.", button: null },
  unavailable: { text: "Não consegui achar onde você está. Troque o destaque à mão, aqui em cima.", button: "Tentar de novo" },
};

const noop = () => {};

export function MyRoutesView(p: MyRoutesViewProps) {
  const header = (
    <PageHeader
      title="Meus trajetos"
      action={
        <Link href="/ajustes" class="head-link">
          <SlidersIcon />
          Ajustes
        </Link>
      }
    />
  );

  if (p.journeys.length === 0) {
    return (
      <>
        {header}
        <EmptyState title="Nenhum trajeto guardado">
          Um trajeto é "de onde" e "para onde". As linhas que servem aparecem sozinhas.
        </EmptyState>
        <Link href="/novo" class="btn primary">
          Criar meu primeiro trajeto
        </Link>
        <Link href="/explorar" class="btn">
          Explorar sem guardar
        </Link>
      </>
    );
  }

  const selected = p.journeys.find((j) => j.id === p.selectedId) ?? p.journeys[0]!;
  const state = p.states[selected.id] ?? EMPTY_STATE;
  const others = p.journeys.filter((j) => j.id !== selected.id);
  const anyLoading = p.journeys.some((j) => (p.states[j.id] ?? EMPTY_STATE).loading);
  const generatedAt = state.data ? Date.parse(state.data.generatedAt) : null;
  const ageMin = generatedAt === null ? 0 : Math.floor((p.now - generatedAt) / 60_000);
  const stamp =
    generatedAt === null ? null : `dado das ${clockHMS(generatedAt)}${ageMin >= 2 ? ` · há ${ageMin} min` : ""}`;
  const hint = p.refreshNote ?? (anyLoading ? "buscando…" : !p.online ? `sem rede${stamp ? " · " + stamp : ""}` : stamp);
  const invite = p.location === "on" ? null : LOCATION_INVITE[p.location];

  return (
    <>
      {header}
      <Segmented
        label="O que aparece grande em cada ônibus"
        value={p.highlight}
        onChange={p.onHighlight}
        options={[
          { value: "far", label: "Longe · a hora", ...(p.highlight === "far" ? { hint: p.highlightHint } : {}) },
          { value: "at", label: "No ponto · os pontos", ...(p.highlight === "at" ? { hint: p.highlightHint } : {}) },
        ]}
      />
      {invite && (
        <div class="mt-loc">
          <span>{invite.text}</span>
          {invite.button && (
            <Button inline onClick={p.onAskLocation}>
              {invite.button}
            </Button>
          )}
        </div>
      )}

      <JourneyPanel
        key={selected.id}
        journey={selected}
        state={state}
        now={p.now}
        highlight={p.highlight}
        online={p.online}
        onRetry={p.onRefresh}
        onOpenLine={p.onOpenLine ?? noop}
        onEdit={p.onEdit ?? noop}
        {...(p.onOriginRadius ? { onOriginRadius: p.onOriginRadius } : {})}
      />

      {others.length > 0 && (
        <div class="tro" role="group" aria-label="Outros trajetos">
          {others.map((j) => (
            <OtherJourney key={j.id} journey={j} state={p.states[j.id] ?? EMPTY_STATE} now={p.now} onSelect={p.onSelect} />
          ))}
        </div>
      )}

      <div class={p.embedded ? "mt-act embedded" : "mt-act"}>
        <Button onClick={p.onRefresh} disabled={!p.online} {...(hint ? { hint } : {})}>
          ↻ Atualizar
        </Button>
      </div>

      {p.openLine != null && (
        <BusDrawer
          journey={selected}
          line={p.openLine}
          state={state}
          now={p.now}
          online={p.online}
          onClose={p.onCloseLine ?? noop}
          onToggleMine={p.onToggleMine ?? noop}
          embedded={p.embedded ?? false}
        />
      )}

      {p.editing && (
        <EditJourney
          key={"editar-" + selected.id}
          journey={selected}
          onRename={p.onRename ?? noop}
          onRemove={p.onRemove ?? noop}
          onClose={p.onCloseEdit ?? noop}
          embedded={p.embedded ?? false}
        />
      )}
    </>
  );
}

/** A hora do aparelho, renovada de tempos em tempos (para a idade do GPS andar sozinha). */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function MyRoutesPage() {
  const [journeys, setJourneys] = useState<SavedJourney[]>(() => readJourneys());
  const [editing, setEditing] = useState(false);
  const chosen = useQueryParam("t");
  const openLine = useQueryParam("linha");
  const { states, refresh } = useJourneysData(journeys);
  const online = useOnline();
  const location = useLocation();
  const now = useNow(10_000);
  // a troca à mão vale até sair da tela: mora só no estado deste componente
  const [manual, setManual] = useState<Highlight | null>(null);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  // a gaveta foi aberta por um toque nesta visita (há uma entrada no histórico para desfazer)?
  const openedHere = useRef(false);

  const selected = journeys.find((j) => j.id === chosen) ?? journeys[0] ?? null;

  // a distância até o ponto de embarque mais perto (os que a API usou; sem eles, a origem guardada)
  const distance = useMemo(() => {
    if (!selected || location.status !== "on" || !location.position) return null;
    const used = states[selected.id]?.data?.boarding.used ?? [];
    const stops = used.length > 0 ? used : [selected.origin];
    return Math.min(...stops.map((s) => distanceM(location.position!, s)));
  }, [selected, location, states]);

  const auto: Highlight = distance !== null && distance <= AT_STOP_RADIUS_M ? "at" : "far";
  const highlight = manual ?? auto;
  const highlightHint =
    manual !== null && manual !== auto
      ? "escolhido à mão"
      : distance === null
        ? "não sei onde você está"
        : `você está a ${formatDistance(distance)} dele`;

  useEffect(() => {
    if (refreshNote === null) return;
    const id = setTimeout(() => setRefreshNote(null), 4000);
    return () => clearTimeout(id);
  }, [refreshNote]);

  return (
    <MyRoutesView
      journeys={journeys}
      selectedId={selected?.id ?? null}
      states={states}
      now={now}
      online={online}
      highlight={highlight}
      highlightHint={highlightHint}
      location={location.status}
      onHighlight={setManual}
      onAskLocation={requestLocation}
      onSelect={(id) => setQueryParam("t", id)}
      onRefresh={() => {
        const busy = journeys.some((j) => states[j.id]?.loading);
        if (refresh() === 0 && !busy) setRefreshNote("já busquei há pouco; tento de novo em instantes");
      }}
      refreshNote={refreshNote}
      openLine={selected ? openLine : null}
      onOpenLine={(line) => {
        // empilha uma entrada: o voltar do aparelho fecha a gaveta sem sair da tela
        openedHere.current = true;
        setQueryParam("linha", line, { push: true });
      }}
      onCloseLine={() => {
        if (openedHere.current) {
          openedHere.current = false;
          window.history.back();
        } else {
          // chegou pela URL (recarregou com a gaveta aberta): não há o que desfazer no histórico
          setQueryParam("linha", null);
        }
      }}
      editing={editing && selected !== null}
      onEdit={() => setEditing(true)}
      onCloseEdit={() => setEditing(false)}
      onRename={(nickname) => {
        if (!selected) return;
        const next = journeys.map((j) => (j.id === selected.id ? { ...j, nickname } : j));
        saveJourneys(next);
        setJourneys(next);
        setEditing(false);
      }}
      onRemove={() => {
        if (!selected) return;
        const next = journeys.filter((j) => j.id !== selected.id);
        saveJourneys(next);
        setJourneys(next);
        setEditing(false);
        // o trajeto da URL não existe mais: volta para o primeiro que sobrou
        setQueryParam("t", null);
      }}
      onOriginRadius={(radiusM) => {
        if (!selected) return;
        // voltar ao começo: quem tem pontos escolhidos volta a eles (sem o campo); quem é lugar, a 250 m
        const { originRadiusM: _old, ...rest } = selected;
        const back = selected.origin.stopIds.length > 0 ? rest : { ...rest, originRadiusM: DEFAULT_ORIGIN_RADIUS_M };
        const changed: SavedJourney = radiusM === null ? back : { ...rest, originRadiusM: radiusM };
        const next = journeys.map((j) => (j.id === selected.id ? changed : j));
        saveJourneys(next);
        setJourneys(next);
      }}
      onToggleMine={(line) => {
        if (!selected) return;
        const next = journeys.map((j) =>
          j.id !== selected.id
            ? j
            : { ...j, myLines: j.myLines.includes(line) ? j.myLines.filter((l) => l !== line) : [...j.myLines, line] },
        );
        saveJourneys(next);
        setJourneys(next);
      }}
    />
  );
}
