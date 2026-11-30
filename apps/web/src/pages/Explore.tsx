/*
  Explorar (rota "/explorar"). O desenho está em docs/08-desenho-explorar.md.
  ExploreView só desenha; ExplorePage liga o desenho à URL (onde mora a busca inteira),
  à API, à localização e ao relógio. Nada é guardado, a não ser os lugares usados há pouco.
  O "de" e o "para" são caixas de endereço (src/places/PlaceField.tsx): endereço pelo OpenStreetMap,
  pino no mapa ou lugar guardado. A entrada antiga (busca no cadastro dos ônibus e a "altura" de
  uma rua) está parada em ExploreOldEntry.tsx.
*/
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JourneyFailure } from "../api/journeys.ts";
import { Banner, Button, Loading, Segmented } from "../components/controls.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { EMPTY_STATE, type JourneyState, useJourneysData } from "../journeys/controller.ts";
import { draftQuery, EXPLORED_DEST, readDraft } from "../journeys/draft.ts";
import {
  buildExploreResult,
  DEFAULT_DEST_RADIUS_M,
  DEFAULT_FROM_RADIUS_M,
  exploreJourney,
  type ExploreQuery,
  exploreQuery,
  exploreRequest,
  FILTER_FROM,
  INCOMPLETE_RETRY_MS,
  MAX_INCOMPLETE_RETRIES,
  type Place,
  radiusCovering,
  readExplore,
  readRecent,
  rememberPlace,
  SHOWN_LINES,
  splitByBoarding,
  WIDER_DEST_RADIUS_M,
} from "../journeys/explore.ts";
import { OriginRadius } from "../journeys/OriginRadius.tsx";
import { distanceM, formatDistance, locateOnce, useLocation } from "../journeys/geo.ts";
import { AT_STOP_RADIUS_M, buildJourneyView, clockHMS, type Highlight } from "../journeys/view.ts";
import { useStore } from "../lib/store.ts";
import { useOnline } from "../net/useOnline.ts";
import { type Locating, MAP_PLACE_NAME, type PickVia, PlaceField } from "../places/PlaceField.tsx";
import { navigate, searchStore } from "../router/router.tsx";
import { BusDrawer } from "./BusDrawer.tsx";
import { BusLine } from "./MyRoutes.tsx";

export type Field = "de" | "para";
export type { Locating };
/** O nome do "de" quando ele veio da localização do celular. */
export const HERE_NAME = "Onde estou";

function failureText(f: JourneyFailure): { title: string; text: string } {
  if (f.reason === "request") return { title: "O servidor do app recusou esta busca.", text: f.message ?? "" };
  if (f.reason === "busy") return { title: f.message ?? "O servidor do app está ocupado.", text: "" };
  if (f.reason === "timeout") {
    return { title: "O servidor do app demorou demais para responder.", text: "A primeira busca num lugar movimentado demora; tente de novo." };
  }
  if (f.reason === "server") return { title: "O servidor do app respondeu com erro.", text: "" };
  return { title: "Não consegui falar com o servidor do app.", text: "Pode ser a sua rede ou o servidor." };
}

export interface ExploreViewProps {
  query: ExploreQuery;
  /** O estado da busca (o mesmo formato de um trajeto de Meus trajetos). */
  state: JourneyState;
  now: number;
  online: boolean;
  /** Qual caixa está aberta (com as sugestões embaixo), se alguma. */
  editing: Field | null;
  recent: readonly Place[];
  locating: Locating;
  highlight: Highlight;
  highlightHint: string;
  onEdit: (field: Field | null) => void;
  /** Um lugar para a caixa: endereço, pino no mapa, guardado ou usado há pouco. */
  onPick: (field: Field, place: Place, via: PickVia) => void;
  onUseLocation: () => void;
  onHighlight: (h: Highlight) => void;
  onRefresh: () => void;
  onRadius: (radiusM: number) => void;
  onFromRadius: (radiusM: number) => void;
  onOpenLine: (line: string) => void;
  onCloseLine: () => void;
  onSave: () => void;
  /** Na vitrine: a barra de baixo e a gaveta ficam no fluxo. */
  embedded?: boolean;
}

export function ExploreView(p: ExploreViewProps) {
  const { query, state } = p;
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState("");
  // os pontos de embarque mais longe cujas linhas a pessoa pediu para ver
  const [opened, setOpened] = useState<readonly number[]>([]);
  const journey = exploreJourney(query);
  const data = state.data;
  const view = journey && data ? buildJourneyView(data, journey, p.now) : null;
  const result = data && view ? buildExploreResult(data, view) : null;
  const incomplete = data !== null && !data.completeness.complete;
  const gaveUp = incomplete && state.incompleteRetries >= MAX_INCOMPLETE_RETRIES && !state.loading;
  const none = result !== null && result.lines.length === 0 && !incomplete;
  const stamp = data ? `dado das ${clockHMS(Date.parse(data.generatedAt))}` : null;
  const hint = state.loading ? "buscando…" : !p.online ? "sem rede" : stamp;
  // sem os dois lugares, a caixa do que falta fica aberta
  const editing = p.editing ?? (!query.from ? "de" : !query.to ? "para" : null);
  // a origem pode ser onde a pessoa está ou um lugar que ela apontou: a frase muda
  const here = query.from?.name === HERE_NAME;

  const all = result?.lines ?? [];
  const split = result ? splitByBoarding(result) : { main: all, others: [] };
  const closed = split.others.filter((g) => !opened.includes(g.boarding.stopId) && g.lines.length > 0);
  const hiddenLines = closed.flatMap((g) => g.lines);
  // na ordem da lista (de verdade antes, depois por horário), sem as linhas dos pontos ainda fechados
  const visible = all.filter((l) => !hiddenLines.includes(l));
  const wanted = filter.trim();
  // o filtro procura em TODAS as linhas, inclusive nas dos pontos fechados
  const matching = wanted === "" ? visible : all.filter((l) => l.line.includes(wanted));
  const shown = showAll || wanted !== "" ? matching : matching.slice(0, SHOWN_LINES);
  const hidden = matching.length - shown.length;

  return (
    <>
      <PageHeader title="Explorar" />
      <div class="pf-pair" role="group" aria-label="De onde para onde">
        <PlaceField
          id="de"
          label="De onde"
          value={query.from}
          open={editing === "de"}
          online={p.online}
          recent={p.recent}
          radiusM={query.fromRadiusM}
          onOpen={() => p.onEdit("de")}
          onClose={() => p.onEdit(null)}
          onPick={(place, via) => p.onPick("de", place, via)}
          onUseLocation={p.onUseLocation}
          locating={p.locating}
        />
        <PlaceField
          id="para"
          label="Para onde"
          value={query.to}
          open={editing === "para"}
          online={p.online}
          recent={p.recent}
          radiusM={query.radiusM}
          onOpen={() => p.onEdit("para")}
          onClose={() => p.onEdit(null)}
          onPick={(place, via) => p.onPick("para", place, via)}
        />
      </div>

      {!p.online && (
        <p class="nt-off" role="status">
          Explorar precisa de rede: os endereços, o mapa e os ônibus vêm da internet.
        </p>
      )}

      {!editing && journey && (
        <>
          {state.failure && p.online && (
            <Banner kind="error" title={failureText(state.failure).title} action={{ label: "Tentar de novo", onClick: p.onRefresh }}>
              {failureText(state.failure).text}
            </Banner>
          )}
          {!data && state.loading && (
            <>
              <p class="ex-wait" role="status">
                Procurando entre as linhas que passam aqui…
              </p>
              <p class="nt-note">A primeira busca num lugar movimentado demora. Da próxima vez, aqui, é na hora.</p>
              <Loading rows={3} />
            </>
          )}
          {incomplete && (
            <Banner
              kind="info"
              title="Ainda estou conhecendo as linhas deste lugar."
              {...(gaveUp ? { action: { label: "Tentar de novo", onClick: p.onRefresh } } : {})}
            >
              {gaveUp ? "Pode faltar ônibus nesta lista. Parei de tentar sozinho." : "Pode faltar ônibus nesta lista. Estou buscando o resto."}
            </Banner>
          )}

          {result && all.length > 0 && (
            <>
              {result.boardings.map((b, i) => (
                <div class="emb" key={b.stopId}>
                  <small>{b.letter ? `embarque ${b.letter}` : "embarque no ponto"}</small>
                  <b>{b.name}</b>
                  <span>
                    {b.distanceM !== null && (b.distanceM < 10 ? (here ? "é onde você está" : "é no lugar apontado") : `a ${formatDistance(b.distanceM)}`)}
                    {" · "}
                    {b.lines.length === 1 ? "1 linha vai para lá deste ponto" : `${b.lines.length} linhas vão para lá deste ponto`}
                  </span>
                  <details class="emb-d">
                    <summary>ver quais</summary>
                    <p>{[...b.lines].sort((x, y) => x.localeCompare(y, "pt-BR", { numeric: true })).join(", ")}</p>
                  </details>
                  {i === 0 && result.nearerUseless && (
                    <p class="emb-no">
                      O ponto mais perto {here ? "de você" : "do lugar apontado"} fica{" "}
                      {result.nearerUseless.distanceM < 10 ? (here ? "aqui mesmo" : "ali mesmo") : `a ${formatDistance(result.nearerUseless.distanceM)}`}, mas por ele{" "}
                      {result.nearerUseless.linesTotal === 1 ? "passa 1 linha, e ela não vai para lá." : `passam ${result.nearerUseless.linesTotal} linhas e nenhuma vai para lá.`}
                    </p>
                  )}
                </div>
              ))}
              <h2 class="ex-count">
                {all.length === 1 ? "1 linha chega lá" : `${all.length} linhas chegam lá`} ·{" "}
                {result.liveCount === 0 ? "nenhuma na rua agora" : `${result.liveCount} na rua agora`}
              </h2>
              <Segmented
                label="O que aparece grande em cada ônibus"
                value={p.highlight}
                onChange={p.onHighlight}
                options={[
                  { value: "far", label: "Longe · a hora", ...(p.highlight === "far" ? { hint: p.highlightHint } : {}) },
                  { value: "at", label: "No ponto · os pontos", ...(p.highlight === "at" ? { hint: p.highlightHint } : {}) },
                ]}
              />
              {all.length > FILTER_FROM && (
                <label class="fld">
                  <span>Filtrar pelo número da linha</span>
                  <input
                    type="search"
                    inputMode="numeric"
                    value={filter}
                    placeholder="ex.: 640"
                    autocomplete="off"
                    onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
                  />
                </label>
              )}
              {wanted !== "" && matching.length === 0 && <p class="nt-note">Nenhuma linha com esse número chega lá.</p>}
              <div class="trl">
                {shown.map((line) => {
                  const letter = result.letterOf[line.line];
                  return (
                    <button
                      type="button"
                      class="busb"
                      key={line.line}
                      aria-haspopup="dialog"
                      title={`Detalhes da linha ${line.line}`}
                      onClick={() => p.onOpenLine(line.line)}
                    >
                      <BusLine
                        line={line}
                        highlight={p.highlight}
                        plainTomorrow={view?.endedToday ?? false}
                        {...(letter ? { tag: `embarque ${letter}` } : {})}
                      />
                    </button>
                  );
                })}
              </div>
              {hidden > 0 && <Button onClick={() => setShowAll(true)}>ver as outras {hidden}</Button>}
              {wanted === "" &&
                closed.map((g) => (
                  <Button key={g.boarding.stopId} onClick={() => setOpened([...opened, g.boarding.stopId])}>
                    {g.lines.length === 1 ? "mais 1 linha" : `mais ${g.lines.length} linhas`} no ponto {g.boarding.letter}
                    {g.boarding.distanceM !== null && `, a ${formatDistance(g.boarding.distanceM)}`}
                  </Button>
                ))}
              {view?.endedToday && <p class="mt-end">Acabou por hoje. Estes são os primeiros de amanhã.</p>}
              <OriginRadius radiusM={query.fromRadiusM} onChange={(r) => p.onFromRadius(r ?? DEFAULT_FROM_RADIUS_M)} />
              <Button onClick={p.onSave}>☆ Guardar este trajeto</Button>
            </>
          )}

          {none && (
            <>
              <EmptyState title="Nenhuma linha vai direto">
                Olhei os pontos a até {formatDistance(query.fromRadiusM)} da origem, dos dois lados da rua, e nenhuma linha passa aqui e chega a até{" "}
                {formatDistance(query.radiusM)} de {query.to?.name}. Este app não monta viagem com troca de ônibus.
              </EmptyState>
              <OriginRadius radiusM={query.fromRadiusM} onChange={(r) => p.onFromRadius(r ?? DEFAULT_FROM_RADIUS_M)} />
              {query.radiusM < WIDER_DEST_RADIUS_M && (
                <Button onClick={() => p.onRadius(WIDER_DEST_RADIUS_M)}>Procurar até {formatDistance(WIDER_DEST_RADIUS_M)} do destino</Button>
              )}
              <Button onClick={() => p.onEdit("para")}>Trocar o destino</Button>
            </>
          )}
        </>
      )}

      {journey && !editing && (
        <div class={p.embedded ? "mt-act embedded" : "mt-act"}>
          <Button onClick={p.onRefresh} disabled={!p.online} {...(hint ? { hint } : {})}>
            ↻ Atualizar
          </Button>
        </div>
      )}

      {journey && query.line !== null && (
        <BusDrawer journey={journey} line={query.line} state={state} now={p.now} online={p.online} onClose={p.onCloseLine} embedded={p.embedded ?? false} />
      )}
    </>
  );
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const CONTROLLER_OPTIONS = {
  persist: false,
  incompleteRetryMs: INCOMPLETE_RETRY_MS,
  maxIncompleteRetries: MAX_INCOMPLETE_RETRIES,
  toRequest: exploreRequest,
};

export function ExplorePage() {
  const search = useStore(searchStore);
  const query = readExplore(search);
  const journey = useMemo(() => exploreJourney(query), [search]);
  const journeys = useMemo(() => (journey ? [journey] : []), [journey]);
  const { states, refresh } = useJourneysData(journeys, CONTROLLER_OPTIONS);
  const state = (journey && states[journey.id]) || EMPTY_STATE;
  const online = useOnline();
  const location = useLocation();
  const now = useNow(10_000);
  const [editing, setEditing] = useState<Field | null>(null);
  const [recent, setRecent] = useState<Place[]>(() => readRecent());
  const [locating, setLocating] = useState<Locating>("idle");
  const [manual, setManual] = useState<Highlight | null>(null);
  const openedHere = useRef(false);

  const go = (change: Partial<ExploreQuery>, push = false) =>
    navigate("/explorar" + exploreQuery({ ...readExplore(window.location.search), ...change }), { replace: !push });

  const used = state.data?.boarding.used ?? [];
  const distance =
    location.status === "on" && location.position && used.length > 0 ? Math.min(...used.map((s) => distanceM(location.position!, s))) : null;
  const auto: Highlight = distance !== null && distance <= AT_STOP_RADIUS_M ? "at" : "far";
  const highlight = manual ?? auto;
  const highlightHint =
    manual !== null && manual !== auto
      ? "escolhido à mão"
      : distance === null
        ? "não sei onde você está"
        : `você está a ${formatDistance(distance)} do ponto`;

  const closeEditor = () => setEditing(null);

  return (
    <ExploreView
      query={query}
      state={state}
      now={now}
      online={online}
      editing={editing}
      recent={recent}
      locating={locating}
      highlight={highlight}
      highlightHint={highlightHint}
      onEdit={setEditing}
      onPick={(field, picked, via) => {
        // "onde estou", arrastado no mapa, deixa de ser onde estou
        const place = via === "map" && picked.name === HERE_NAME ? { ...picked, name: MAP_PLACE_NAME } : picked;
        // os guardados já têm lista própria; um pino sem nome não ajuda como atalho
        if ((via === "address" || via === "recent" || via === "map") && place.name !== MAP_PLACE_NAME) setRecent(rememberPlace(place));
        closeEditor();
        // só ganhou nome: a coordenada é a mesma, a busca não muda
        if (via === "named") go(field === "de" ? { from: place } : { to: place });
        else if (field === "de") go({ from: place, fromRadiusM: DEFAULT_FROM_RADIUS_M, line: null });
        else go({ to: place, radiusM: DEFAULT_DEST_RADIUS_M, line: null });
      }}
      onUseLocation={() => {
        setLocating("asking");
        locateOnce().then(
          (pos) => {
            setLocating("idle");
            closeEditor();
            go({ from: { name: HERE_NAME, lat: round6(pos.lat), lng: round6(pos.lng) }, fromRadiusM: DEFAULT_FROM_RADIUS_M, line: null });
          },
          (why: unknown) => setLocating(why === "denied" ? "denied" : "unavailable"),
        );
      }}
      onHighlight={setManual}
      onRefresh={refresh}
      onRadius={(radiusM) => go({ radiusM })}
      onFromRadius={(fromRadiusM) => go({ fromRadiusM })}
      onOpenLine={(line) => {
        openedHere.current = true;
        go({ line }, true);
      }}
      onCloseLine={() => {
        if (openedHere.current) {
          openedHere.current = false;
          window.history.back();
        } else {
          go({ line: null });
        }
      }}
      onSave={() => {
        // entrega um rascunho pronto ao passo do nome de /novo; quem grava é o "Guardar" de lá
        const data = state.data;
        if (!data || !journey || !query.from || !query.to) return;
        const result = buildExploreResult(data, buildJourneyView(data, journey, now));
        const from = query.from;
        const to = query.to;
        const draft = {
          ...readDraft(""),
          step: "nome" as const,
          mode: "busca" as const,
          q: from.name,
          at: { lat: from.lat, lng: from.lng },
          radiusM: radiusCovering(result.boardings),
          stopIds: result.boardings.map((b) => b.stopId),
          dest: EXPLORED_DEST,
          destAt: { lat: to.lat, lng: to.lng },
          destName: to.name,
          only: result.lines.map((l) => l.line),
          fromRadiusM: query.fromRadiusM,
          name: `${from.name === HERE_NAME ? "Daqui" : from.name} → ${to.name}`.slice(0, 40),
        };
        navigate("/novo" + draftQuery(draft));
      }}
    />
  );
}
