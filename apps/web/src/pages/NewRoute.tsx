/*
  Novo trajeto (rota "/novo"). O desenho está em docs/07-desenho-novo-trajeto.md.
  NewRouteView só desenha (é o que a vitrine mostra); NewRoutePage liga o desenho à URL
  (onde mora o rascunho inteiro), às rotas de lugares, à localização e ao armazenamento.
  Quem não está no ponto diz de onde sai numa caixa de endereço (src/places/PlaceField.tsx):
  endereço pelo OpenStreetMap, pino no mapa ou lugar guardado. A busca pelos nomes do cadastro
  dos ônibus (`/api/places/search`) deixou de alimentar esta tela.
*/
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { destinationsUrl, type Remote, stopsNearUrl, useRemote } from "../api/places.ts";
import type { DestinationDto, DestinationsResponse, DestinationStreetDto, StopNearDto, StopsNearResponse } from "../api/places-types.ts";
import { Banner, Button, Loading } from "../components/controls.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import {
  ANY_STREET,
  AUTO_PICK_M,
  buildJourney,
  DEFAULT_RADIUS_M,
  DESTINATION_RADIUS_M,
  type Draft,
  EXPLORED_DEST,
  draftQuery,
  fold,
  groupHeadings,
  lineLabel,
  linesOf,
  nameSuggestions,
  offsetM,
  originName,
  RADIUS_STEPS_M,
  readDraft,
  SEARCH_RADIUS_M,
  type Step,
  stepsFor,
  stopLetter,
} from "../journeys/draft.ts";
import { DEFAULT_DEST_RADIUS_M, DEFAULT_FROM_RADIUS_M, exploreQuery, type Place, readRecent, rememberPlace, towardsSense } from "../journeys/explore.ts";
import { formatDistance, locateOnce } from "../journeys/geo.ts";
import { readJourneys, saveJourneys } from "../journeys/saved.ts";
import { shortStopName } from "../journeys/view.ts";
import { useStore } from "../lib/store.ts";
import { useOnline } from "../net/useOnline.ts";
import { type Locating, MAP_PLACE_NAME, type PickVia, PlaceField } from "../places/PlaceField.tsx";
import { navigate, searchStore } from "../router/router.tsx";
import { HERE_NAME } from "./Explore.tsx";

export type { Locating };

/** O lugar que está na caixa de endereço: só existe quando a origem foi dita por endereço ou no mapa. */
export function draftPlace(d: Draft): Place | null {
  return d.mode === "busca" && d.at ? { name: d.q.trim() || MAP_PLACE_NAME, lat: d.at.lat, lng: d.at.lng } : null;
}

const STEP_TITLE: Record<Step, string> = {
  "de-onde": "De onde você sai?",
  "para-onde": "Aonde você quer chegar?",
  parte: "Em que parte?",
  linhas: "As linhas que fazem este caminho",
  nome: "Como você chama este trajeto?",
  confirmar: "É este?",
};

/** O passo que dá para mostrar: quem pula etapa pela URL cai na primeira que falta. */
/**
 * O passo de verdade, depois de conhecer o bairro: "em que parte" só existe com mais de uma rua.
 * Enquanto o bairro não carregou, vale o que a URL diz.
 */
export function currentStep(d: Draft, r: Resolved): Step {
  const step = effectiveStep(d);
  return step === "parte" && r.base !== null && !r.hasParts ? "linhas" : step;
}

export function effectiveStep(d: Draft): Step {
  if (d.stopIds.length === 0) return "de-onde";
  if (d.dest === null && d.step !== "de-onde") return "para-onde";
  return d.step;
}

function RemoteProblem({ remote, what }: { remote: Remote<unknown>; what: string }) {
  if (!remote.failure) return null;
  const f = remote.failure;
  const text =
    f.reason === "request" ? (f.message ?? "O pedido saiu errado.") : "Estas buscas não dependem da base da cidade: é o servidor do app.";
  return (
    <Banner kind="error" title={`Não consegui buscar ${what}.`} action={{ label: "Tentar de novo", onClick: remote.retry }}>
      {text}
    </Banner>
  );
}

/* ---------- passo 1: de onde ---------- */

/** Só a posição relativa dos pontos (norte para cima). Não é mapa: não tem ruas. */
function StopsSketch({ at, stops, chosen, radiusM, here }: { at: { lat: number; lng: number }; stops: readonly StopNearDto[]; chosen: readonly number[]; radiusM: number; here: boolean }) {
  const scale = 78 / Math.max(radiusM, 1);
  return (
    <svg class="skt" viewBox="-110 -100 220 200" role="img" aria-label={`Posição dos ${stops.length} pontos em volta, com o norte para cima`}>
      <circle cx="0" cy="0" r="78" class="skt-r" />
      <text x="0" y="-84" class="skt-n" text-anchor="middle">
        N
      </text>
      <text x="84" y="92" class="skt-n" text-anchor="end">
        {formatDistance(radiusM)}
      </text>
      <circle cx="0" cy="0" r="5" class="skt-me" />
      <text x="8" y="14" class="skt-n">
        {here ? "você" : "lugar"}
      </text>
      {stops.map((s, i) => {
        const o = offsetM(at, s);
        const x = Math.max(-96, Math.min(96, o.x * scale));
        const y = Math.max(-86, Math.min(86, -o.y * scale));
        const on = chosen.includes(s.id);
        return (
          <g key={s.id}>
            <circle cx={x} cy={y} r="11" class={on ? "skt-s on" : "skt-s"} />
            <text x={x} y={y + 4} text-anchor="middle" class={on ? "skt-l on" : "skt-l"}>
              {stopLetter(i)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function StopOption({ stop, index, on, onToggle }: { stop: StopNearDto; index: number; on: boolean; onToggle: () => void }) {
  const groups = groupHeadings(stop.lines);
  // os próximos bairros depois do ponto; quando não dá para dizer por eles, a frase "daqui:" já diz os fins de linha
  const sense = towardsSense(stop);
  return (
    <button type="button" role="checkbox" aria-checked={on} class="pick" onClick={onToggle}>
      <span class="pick-box" aria-hidden="true">
        {on ? "✓" : ""}
      </span>
      <span class="pick-b">
        <span class="pick-k">
          {stopLetter(index)} · {stop.distanceM < 10 ? "aqui" : `a ${formatDistance(stop.distanceM)}`}
        </span>
        {sense && <span class="pick-s">sentido {sense}</span>}
        <span class="pick-to">
          {groups.length === 0 && "nenhuma linha conhecida segue daqui"}
          {groups.map((g, i) => (
            <span key={g.destination}>
              {i === 0 ? "daqui: " : ""}
              <b>{g.lines.join(", ")}</b> → {g.destination}
            </span>
          ))}
        </span>
        <span class="pick-a">
          {shortStopName(stop.name)}
          {stop.neighborhood ? ` · ${stop.neighborhood}` : ""}
        </span>
      </span>
    </button>
  );
}

function StepFrom(p: NewRouteViewProps) {
  const { draft, stops } = p;
  const list = stops.data?.stops ?? [];
  const wider = RADIUS_STEPS_M.find((r) => r > draft.radiusM);
  return (
    <>
      <Button variant={draft.mode === null ? "primary" : "secondary"} aria-pressed={draft.mode === "aqui"} onClick={p.onUseLocation}>
        ◎ Estou no ponto agora
      </Button>

      {p.locating === "asking" && <p class="nt-note">Procurando onde você está…</p>}
      {p.locating === "denied" && (
        <Banner kind="warn" title="A localização está bloqueada para este app.">
          Sem problema: diga o endereço de onde você sai, ou aponte no mapa.
        </Banner>
      )}
      {p.locating === "unavailable" && (
        <Banner kind="warn" title="Não consegui achar onde você está.">
          Tente de novo ao ar livre, ou diga o endereço de onde você sai.
        </Banner>
      )}

      <PlaceField
        id="origem"
        label="Não estou lá: de onde você sai"
        value={draftPlace(draft)}
        open={p.placeOpen}
        online={p.online}
        recent={p.recent}
        radiusM={draft.radiusM}
        onOpen={() => p.onPlaceOpen(true)}
        onClose={() => p.onPlaceOpen(false)}
        onPick={p.onPickPlace}
      />

      {draft.at && !p.placeOpen && (
        <>
          {stops.loading && (
            <>
              <p class="nt-note">Procurando os pontos a até {formatDistance(draft.radiusM)}…</p>
              <Loading rows={2} />
            </>
          )}
          <RemoteProblem remote={stops} what="os pontos" />
          {stops.data && list.length === 0 && (
            <EmptyState title={`Não achei ponto a ${formatDistance(draft.radiusM)}`}>
              {wider ? "Posso procurar mais longe." : "Tente buscar pelo nome da rua onde o ponto fica."}
            </EmptyState>
          )}
          {stops.data && list.length === 0 && wider && <Button onClick={() => p.onRadius(wider)}>Procurar até {formatDistance(wider)}</Button>}
          {list.length > 0 && (
            <>
              <h3 class="nt-h">
                {list.length === 1 ? "1 ponto" : `${list.length} pontos`} a até {formatDistance(draft.radiusM)}
              </h3>
              <p class="nt-note">Toque no seu. O que desempata os dois lados da rua é para onde os ônibus seguem.</p>
              {list.length > 1 && (
                <StopsSketch at={draft.at} stops={list} chosen={draft.stopIds} radiusM={draft.radiusM} here={draft.mode === "aqui"} />
              )}
              <div class="nt-list" role="group" aria-label="Pontos perto">
                {list.map((s, i) => (
                  <StopOption key={s.id} stop={s} index={i} on={draft.stopIds.includes(s.id)} onToggle={() => p.onToggleStop(s.id)} />
                ))}
              </div>
              {wider && <Button onClick={() => p.onRadius(wider)}>Não é nenhum: procurar até {formatDistance(wider)}</Button>}
            </>
          )}
        </>
      )}
    </>
  );
}

/* ---------- passo 2: para onde ---------- */

const lineList = (d: DestinationDto) => d.lines.map(lineLabel).join(", ");

function StepTo(p: NewRouteViewProps) {
  const [filter, setFilter] = useState("");
  const { destinations, draft } = p;
  const all = destinations.data?.destinations ?? [];
  const wanted = fold(filter);
  const shown = wanted === "" ? all : all.filter((d) => fold(d.name).includes(wanted));
  return (
    <>
      <p class="nt-note">
        Os bairros por onde passam os ônibus que saem do ponto que você marcou. A lista segue o caminho do ônibus: o primeiro é o mais
        perto do embarque.
      </p>
      {destinations.loading && <Loading rows={3} />}
      <RemoteProblem remote={destinations} what="os bairros do caminho" />
      {draft.at && (
        <>
          <Button onClick={p.onAddressDest}>Prefiro dizer o endereço de chegada, ou apontar no mapa</Button>
          <p class="nt-note">Abre o Explorar com esta saída. Lá, "Guardar este trajeto" traz você de volta para dar o nome.</p>
        </>
      )}
      {destinations.data && all.length === 0 && (
        <EmptyState title="Nenhum bairro adiante">Deste ponto os ônibus já estão chegando ao fim. Volte e marque o ponto do outro lado da rua.</EmptyState>
      )}
      {all.length > 0 && (
        <>
          <label class="fld">
            <span>Filtrar pelo nome</span>
            <input type="search" value={filter} placeholder="ex.: Centro" autocomplete="off" onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
          </label>
          {shown.length === 0 && <p class="nt-note">Nenhum bairro com esse nome neste caminho.</p>}
          <div class="nt-list" role="radiogroup" aria-label="Bairros do caminho">
            {shown.map((d, i) => (
              <Fragment key={d.id}>
                {d.kind === "street" && shown[i - 1]?.kind !== "street" && <h3 class="nt-h">Ruas sem bairro</h3>}
              <button type="button" role="radio" aria-checked={draft.dest === d.id} class="pick" onClick={() => p.onPickDest(d.id)}>
                <span class="pick-box round" aria-hidden="true">
                  {draft.dest === d.id ? "●" : ""}
                </span>
                <span class="pick-b">
                  <span class="pick-to">
                    <b>{d.name}</b>
                    {d.kind === "street" && <small class="dado">rua</small>}
                  </span>
                  <span class="pick-a">
                    {d.lines.length === 1 ? "1 linha" : `${d.lines.length} linhas`}: {lineList(d)}
                  </span>
                </span>
              </button>
              </Fragment>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/* ---------- o que já foi escolhido, resolvido contra as respostas ---------- */

export interface Resolved {
  stops: StopNearDto[];
  /** O destino como vai ser guardado: o bairro, ou a rua escolhida dentro dele. */
  destination: DestinationDto | null;
  /** O bairro escolhido, antes de dizer em que parte. */
  base: DestinationDto | null;
  /** As ruas do bairro (o passo "em que parte" só existe com mais de uma). */
  streets: DestinationStreetDto[];
  hasParts: boolean;
  lines: { number: string; name: string }[];
  suggestions: string[];
  nickname: string;
}

/** O destino de um rascunho pronto do Explorar: o lugar exato, com as linhas que serviram lá. */
function exploredDestination(draft: Draft, stops: readonly StopNearDto[]): DestinationDto | null {
  if (!draft.destAt) return null;
  const nameOf = (n: string) => stops.flatMap((s) => s.lines).find((l) => l.number === n)?.name ?? "";
  return {
    id: EXPLORED_DEST,
    kind: "neighborhood",
    name: draft.destName ?? "lugar apontado",
    lat: draft.destAt.lat,
    lng: draft.destAt.lng,
    stopCount: 0,
    order: 0,
    lines: (draft.only ?? []).map((n) => ({ number: n, name: nameOf(n) })),
    boardings: [],
    streets: [],
  };
}

export function resolve(draft: Draft, stops: StopsNearResponse | null, destinations: DestinationsResponse | null): Resolved {
  const chosen = (stops?.stops ?? []).filter((s) => draft.stopIds.includes(s.id));
  const destination =
    draft.dest === EXPLORED_DEST && draft.destAt
      ? exploredDestination(draft, chosen)
      : (destinations?.destinations.find((d) => d.id === draft.dest) ?? null);
  const base = destination;
  const streets = base?.streets ?? [];
  const hasParts = streets.length > 1;
  const street = hasParts ? streets.find((s) => s.name === draft.street) : undefined;
  // escolhida a rua, o destino guardado passa a ser a coordenada dela; as linhas continuam as do bairro inteiro
  const placed = base && street ? { ...base, name: `${base.name} · ${street.name}`, lat: street.lat, lng: street.lng } : base;
  const suggestions = base ? nameSuggestions(chosen, base) : [];
  return {
    stops: chosen,
    destination: placed,
    base,
    streets,
    hasParts,
    lines: base ? linesOf(base) : [],
    suggestions,
    nickname: (draft.name ?? suggestions[0] ?? "").trim(),
  };
}

/** Para onde a linha segue a partir dos pontos marcados ("Passos"), para conferir. */
function headingOf(line: string, stops: readonly StopNearDto[]): string | null {
  for (const s of stops) {
    const l = s.lines.find((x) => x.number === line);
    const first = l?.headings[0];
    if (first) return first.destination;
  }
  return null;
}

/* ---------- passo "em que parte" (só quando o bairro tem mais de uma rua) ---------- */

function StepPart(p: NewRouteViewProps & { r: Resolved }) {
  const { r, draft } = p;
  const option = (value: string, title: string, sub: string) => (
    <button type="button" role="radio" aria-checked={draft.street === value} class="pick" key={value} onClick={() => p.onPickStreet(value)}>
      <span class="pick-box round" aria-hidden="true">
        {draft.street === value ? "●" : ""}
      </span>
      <span class="pick-b">
        <span class="pick-to">
          <b>{title}</b>
        </span>
        <span class="pick-a">{sub}</span>
      </span>
    </button>
  );
  return (
    <>
      <p class="nt-note">
        As linhas atravessam {r.base?.name} por ruas diferentes. Diga a rua para eu contar a distância até onde você quer chegar.
      </p>
      <div class="nt-list" role="radiogroup" aria-label={`Ruas de ${r.base?.name ?? "bairro"}`}>
        {r.streets.map((s) =>
          option(s.name, s.name, `${s.lines.length === 1 ? "1 linha passa" : `${s.lines.length} linhas passam`} aqui: ${s.lines.map(lineLabel).join(", ")}`),
        )}
        {option(ANY_STREET, "Tanto faz, qualquer parte", `todas as ${r.lines.length} linhas do bairro`)}
      </div>
    </>
  );
}

/* ---------- passos das linhas, do nome e de confirmar ---------- */

function StepLines(p: NewRouteViewProps & { r: Resolved }) {
  return (
    <>
      <p class="nt-note">
        Elas vêm sozinhas, e todas aparecem no trajeto. As marcadas são as suas; as outras levam "+ nova".
      </p>
      <div class="nt-list" role="group" aria-label="Linhas que servem">
        {p.r.lines.map((l) => {
          const on = !p.draft.off.includes(l.number);
          const to = headingOf(l.number, p.r.stops);
          return (
            <button type="button" role="checkbox" aria-checked={on} class="pick" key={l.number} onClick={() => p.onToggleLine(l.number)}>
              <span class="pick-box" aria-hidden="true">
                {on ? "★" : ""}
              </span>
              <span class="num">{l.number}</span>
              <span class="pick-b">
                <span class="pick-to">
                  <b>{l.name}</b>
                </span>
                {to && <span class="pick-a">segue para {to}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function StepName(p: NewRouteViewProps & { r: Resolved }) {
  const value = p.draft.name ?? p.r.suggestions[0] ?? "";
  return (
    <>
      <label class="fld">
        <span>O nome é seu: pode ser qualquer um</span>
        <input type="text" value={value} maxLength={40} autocomplete="off" onInput={(e) => p.onName((e.target as HTMLInputElement).value)} />
      </label>
      <div class="nt-chips" role="group" aria-label="Sugestões de nome">
        {p.r.suggestions.map((s) => (
          <button type="button" class="chip" aria-pressed={value === s} key={s} onClick={() => p.onName(s)}>
            {s}
          </button>
        ))}
      </div>
      <p class="nt-note">
        Para conferir, as linhas e para onde cada uma segue na base:{" "}
        {p.r.lines.map((l, i) => (
          <span key={l.number}>
            {i > 0 ? " · " : ""}
            <b>{l.number}</b> → {headingOf(l.number, p.r.stops) ?? l.name}
          </span>
        ))}
      </p>
    </>
  );
}

function StepConfirm(p: NewRouteViewProps & { r: Resolved }) {
  const { r, draft } = p;
  if (!r.destination) return null;
  return (
    <div class="nt-sum">
      <div class="trh">
        <h3>{r.nickname}</h3>
        <small>
          {originName(r.stops)} → {r.destination.name}
        </small>
      </div>
      <p>
        <b>embarca em</b> {r.stops.map((s) => shortStopName(s.name)).join(" ou ")}
      </p>
      {draft.fromRadiusM !== null && (
        <p>
          <b>procura pontos</b> a até {draft.fromRadiusM} m da saída
        </p>
      )}
      <p>
        <b>chega</b> a até {DESTINATION_RADIUS_M} m de {r.destination.name}
      </p>
      <p class="nt-lines">
        <b>linhas</b>
        {r.lines.map((l) => (
          <span key={l.number} class="nc">
            <span class="num">{l.number}</span>
            {draft.off.includes(l.number) && <span class="tagn">+ nova</span>}
          </span>
        ))}
      </p>
    </div>
  );
}

/* ---------- a tela ---------- */

export interface NewRouteViewProps {
  draft: Draft;
  online: boolean;
  locating: Locating;
  /** A caixa de endereço da origem está aberta (com as sugestões embaixo). */
  placeOpen: boolean;
  /** Lugares usados há pouco (os mesmos do Explorar). */
  recent: readonly Place[];
  stops: Remote<StopsNearResponse>;
  destinations: Remote<DestinationsResponse>;
  onUseLocation: () => void;
  onPlaceOpen: (open: boolean) => void;
  /** O lugar de onde se sai, dito por endereço, no mapa, ou tirado dos guardados. */
  onPickPlace: (place: Place, via: PickVia) => void;
  /** No passo "para onde": trocar a lista de bairros pelo endereço de chegada (vai para o Explorar). */
  onAddressDest: () => void;
  onToggleStop: (id: number) => void;
  onRadius: (radiusM: number) => void;
  onPickDest: (id: string) => void;
  /** O nome da rua, ou ANY_STREET. */
  onPickStreet: (street: string) => void;
  onToggleLine: (line: string) => void;
  onName: (name: string) => void;
  onNext: () => void;
  onBack: () => void;
  onSave: () => void;
  /** Na vitrine: a barra de baixo fica no fluxo. */
  embedded?: boolean;
}

export function NewRouteView(p: NewRouteViewProps) {
  const r = resolve(p.draft, p.stops.data, p.destinations.data);
  const step = currentStep(p.draft, r);
  const steps = stepsFor(r.hasParts);
  const index = Math.max(0, steps.indexOf(step));
  const waiting = step !== "de-onde" && step !== "para-onde" && (p.stops.loading || p.destinations.loading);
  const lost = step !== "de-onde" && step !== "para-onde" && !waiting && !r.destination;

  const canNext =
    step === "de-onde"
      ? p.draft.stopIds.length > 0
      : step === "para-onde"
        ? p.draft.dest !== null
        : step === "parte"
          ? p.draft.street !== null
          : step === "linhas"
          ? r.destination !== null
          : step === "nome"
            ? r.nickname !== ""
            : r.destination !== null && r.nickname !== "" && r.stops.length > 0;

  return (
    <>
      <PageHeader title="Novo trajeto" />
      <div class="steph">
        <small>
          Passo {index + 1} de {steps.length}
        </small>
        <h2>{step === "parte" && r.base ? `${r.base.name}: em que parte?` : STEP_TITLE[step]}</h2>
      </div>

      {!p.online && (
        <p class="nt-off" role="status">
          Guardar um trajeto precisa de rede: os pontos e os bairros vêm do servidor.
        </p>
      )}

      {step === "de-onde" && <StepFrom {...p} />}
      {step === "para-onde" && <StepTo {...p} />}
      {waiting && <Loading rows={3} />}
      {step !== "de-onde" && step !== "para-onde" && (
        <>
          <RemoteProblem remote={p.stops} what="os pontos" />
          <RemoteProblem remote={p.destinations} what="os bairros do caminho" />
        </>
      )}
      {lost && !p.stops.failure && !p.destinations.failure && (
        <EmptyState title="Perdi o fio deste trajeto">O destino escolhido não aparece mais neste caminho. Volte um passo e escolha de novo.</EmptyState>
      )}
      {step === "parte" && r.base && <StepPart {...p} r={r} />}
      {step === "linhas" && r.destination && <StepLines {...p} r={r} />}
      {step === "nome" && r.destination && <StepName {...p} r={r} />}
      {step === "confirmar" && r.destination && <StepConfirm {...p} r={r} />}

      <div class={p.embedded ? "mt-act two embedded" : "mt-act two"}>
        <Button onClick={p.onBack}>{index === 0 ? "Cancelar" : "Voltar"}</Button>
        {step === "confirmar" ? (
          <Button variant="primary" disabled={!canNext} onClick={p.onSave}>
            Guardar
          </Button>
        ) : (
          <Button variant="primary" disabled={!canNext} onClick={p.onNext}>
            Continuar
          </Button>
        )}
      </div>
    </>
  );
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function NewRoutePage() {
  const search = useStore(searchStore);
  const draft = readDraft(search);
  const online = useOnline();
  const [locating, setLocating] = useState<Locating>("idle");
  const [placeOpen, setPlaceOpen] = useState(false);
  const [recent, setRecent] = useState<Place[]>(() => readRecent());
  // quantos passos esta visita empilhou no histórico (para o Voltar da tela saber se pode desfazer)
  const pushed = useRef(0);
  // em qual lugar o ponto sozinho já foi marcado (para não remarcar depois que a pessoa desmarca)
  const autoPicked = useRef<string | null>(null);

  const go = (change: Partial<Draft>, push = false) => {
    if (push) pushed.current++;
    navigate("/novo" + draftQuery({ ...readDraft(window.location.search), ...change }), { replace: !push });
  };

  const urlStep = effectiveStep(draft);
  const stops = useRemote<StopsNearResponse>(draft.at ? stopsNearUrl(draft.at, draft.radiusM) : null);
  const destinations = useRemote<DestinationsResponse>(
    urlStep !== "de-onde" && draft.stopIds.length > 0 ? destinationsUrl(draft.stopIds) : null,
  );

  // estando no lugar, um ponto sozinho a menos de 30 m já vem marcado para confirmar
  useEffect(() => {
    if (draft.mode !== "aqui" || !draft.at || !stops.data || draft.stopIds.length > 0) return;
    const key = `${draft.at.lat},${draft.at.lng}`;
    if (autoPicked.current === key) return;
    autoPicked.current = key;
    const close = stops.data.stops.filter((s) => s.distanceM < AUTO_PICK_M);
    if (close.length === 1) go({ stopIds: [close[0]!.id] });
  }, [draft.mode, draft.at?.lat, draft.at?.lng, stops.data, draft.stopIds.length]);

  const r = resolve(draft, stops.data, destinations.data);
  const step = currentStep(draft, r);
  const steps = stepsFor(r.hasParts);

  return (
    <NewRouteView
      draft={draft}
      online={online}
      locating={locating}
      placeOpen={placeOpen}
      recent={recent}
      stops={stops}
      destinations={destinations}
      onUseLocation={() => {
        setLocating("asking");
        locateOnce().then(
          (pos) => {
            setLocating("idle");
            setPlaceOpen(false);
            go({ mode: "aqui", q: "", at: { lat: round6(pos.lat), lng: round6(pos.lng) }, radiusM: DEFAULT_RADIUS_M, stopIds: [], dest: null, off: [] });
          },
          (why: unknown) => {
            setLocating(why === "denied" ? "denied" : "unavailable");
            // sem localização, o caminho é o endereço: a caixa já abre
            setPlaceOpen(true);
            go({ mode: "busca" });
          },
        );
      }}
      onPlaceOpen={setPlaceOpen}
      onPickPlace={(place, via) => {
        setLocating("idle");
        setPlaceOpen(false);
        if ((via === "address" || via === "recent" || via === "map") && place.name !== MAP_PLACE_NAME) setRecent(rememberPlace(place));
        // só ganhou nome: os pontos em volta são os mesmos, o que já foi marcado continua
        if (via === "named") go({ q: place.name });
        else go({ mode: "busca", q: place.name, at: { lat: place.lat, lng: place.lng }, radiusM: SEARCH_RADIUS_M, stopIds: [], dest: null, street: null, off: [], destAt: null, destName: null, only: null });
      }}
      onAddressDest={() => {
        if (!draft.at) return;
        const from = { name: draft.mode === "aqui" ? HERE_NAME : draft.q.trim() || MAP_PLACE_NAME, lat: draft.at.lat, lng: draft.at.lng };
        navigate("/explorar" + exploreQuery({ from, to: null, fromRadiusM: DEFAULT_FROM_RADIUS_M, radiusM: DEFAULT_DEST_RADIUS_M, line: null }));
      }}
      onToggleStop={(id) =>
        go({
          stopIds: draft.stopIds.includes(id) ? draft.stopIds.filter((x) => x !== id) : [...draft.stopIds, id],
          // mudou de onde sai: o destino e as linhas escolhidas antes deixam de valer
          dest: null,
          street: null,
          off: [],
          destAt: null,
          destName: null,
          only: null,
        })
      }
      onRadius={(radiusM) => go({ radiusM })}
      onPickDest={(id) => go({ dest: id, street: null, off: [], name: null, destAt: null, destName: null, only: null })}
      onPickStreet={(street) => {
        // as linhas que passam na rua escolhida vêm como "minhas"; as outras do bairro, desmarcadas
        const here = r.streets.find((s) => s.name === street);
        const mine = here ? here.lines.map((l) => l.number) : null;
        go({ street, off: mine ? r.lines.map((l) => l.number).filter((n) => !mine.includes(n)) : [] });
      }}
      onToggleLine={(line) => go({ off: draft.off.includes(line) ? draft.off.filter((l) => l !== line) : [...draft.off, line] })}
      onName={(name) => go({ name })}
      onNext={() => {
        const next = steps[steps.indexOf(step) + 1];
        if (next) go({ step: next }, true);
      }}
      onBack={() => {
        const i = steps.indexOf(step);
        if (i <= 0) {
          navigate("/");
        } else if (pushed.current > 0) {
          pushed.current--;
          window.history.back();
        } else {
          // chegou a este passo pela URL (recarregou): não há entrada para desfazer
          go({ step: steps[i - 1]! });
        }
      }}
      onSave={() => {
        // do Explorar: a origem é o lugar de lá, com o raio escolhido lá (não depende dos pontos já terem carregado)
        const place =
          draft.destAt && draft.at && draft.fromRadiusM !== null
            ? {
                name: (draft.q.trim() === "" || draft.q === HERE_NAME ? originName(r.stops) : draft.q.trim()) || MAP_PLACE_NAME,
                lat: draft.at.lat,
                lng: draft.at.lng,
                radiusM: draft.fromRadiusM,
              }
            : null;
        if (!r.destination || (r.stops.length === 0 && !place) || r.nickname === "") return;
        const saved = readJourneys();
        const journey = buildJourney({
          nickname: r.nickname,
          stops: r.stops,
          destination: r.destination,
          off: draft.off,
          takenIds: saved.map((j) => j.id),
          now: Date.now(),
          ...(place ? { place } : {}),
        });
        saveJourneys([...saved, journey]);
        navigate(`/?t=${encodeURIComponent(journey.id)}`);
      }}
    />
  );
}
