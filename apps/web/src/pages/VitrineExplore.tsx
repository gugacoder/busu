/*
  Vitrine do Explorar (só em desenvolvimento): os estados da tela, com respostas reais gravadas
  do servidor (as mesmas dos testes).
  /vitrine?galeria=light&so=explorar   cobre a janela com todos os quadros.
  Os últimos quadros são a caixa de endereço (src/places/PlaceField.tsx) em cada estado.
*/
import type { GeocodeResponse } from "../api/geocode-types.ts";
import type { JourneyResponse } from "../api/journeys-types.ts";
import type { Remote } from "../api/places.ts";
import { EMPTY_STATE, type JourneyState } from "../journeys/controller.ts";
import { type Place, readExplore } from "../journeys/explore.ts";
import { PlaceFieldView, type PlaceFieldViewProps } from "../places/PlaceField.tsx";
import { EditPlaceSheet, SavePlaceSheet } from "../places/SavedPlaceSheets.tsx";
import oneJson from "../../test/fixtures/explore/journeys-rio-branco-rodoviaria.json";
import threeJson from "../../test/fixtures/explore/journeys-rio-branco-rodoviaria-r400.json";
import ruaExemploJson from "../../test/fixtures/geocode/rua-do-exemplo.json";
import { ExploreView } from "./Explore.tsx";

const one = oneJson as unknown as JourneyResponse;
const three = threeJson as unknown as JourneyResponse;
const ruaExemplo = ruaExemploJson as unknown as GeocodeResponse;
const noop = () => {};
const idle: Remote<GeocodeResponse> = { loading: false, data: null, failure: null, retry: noop };

/** Um lugar guardado de exemplo (fictício). */
const GUARDADO: Place = { name: "Casa", lat: -21.639758, lng: -43.26857 };
const HALFELD: Place = { name: "Rua Halfeld", lat: -21.761348, lng: -43.349607 };

/** A caixa de endereço, parada em cada estado (sem rede, sem gavetas). */
const fieldScenes = (): { title: string; props: Partial<PlaceFieldViewProps> }[] => [
  { title: "aberta, antes de digitar", props: { open: true, saved: [GUARDADO], recent: [HALFELD], onUseLocation: noop } },
  { title: "sugestões de 'Rua do Exemplo'", props: { open: true, typed: "Rua do Exemplo", suggestions: { ...idle, data: ruaExemplo } } },
  { title: "procurando", props: { open: true, typed: "Rua Halfeld", suggestions: { ...idle, loading: true } } },
  { title: "não achei", props: { open: true, typed: "Rua Que Não Existe", suggestions: { ...idle, data: { query: "Rua Que Não Existe", results: [] } } } },
  {
    title: "o serviço de endereços falhou",
    props: {
      open: true,
      typed: "Rua Halfeld",
      suggestions: { ...idle, failure: { ok: false, reason: "server", status: 502, message: "O serviço de endereços não respondeu." } },
    },
  },
  { title: "sem rede", props: { open: true, online: false, typed: "Rua Halfeld" } },
  { title: "rua escolhida: oferece o mapa", props: { value: HALFELD, streetHint: true } },
  { title: "lugar guardado", props: { value: GUARDADO, saved: [GUARDADO] } },
];

function FieldFrames({ theme }: { theme: "light" | "dark" }) {
  return (
    <>
      {fieldScenes().map((s) => (
        <div class="gal-f" data-theme={theme} key={s.title}>
          <h3>Caixa de endereço: {s.title}</h3>
          <PlaceFieldView
            id={`vitrine-${theme}-${s.title}`}
            label="De onde"
            value={null}
            open={false}
            online
            typed={null}
            suggestions={idle}
            saved={[]}
            recent={[]}
            onOpen={noop}
            onClose={noop}
            onType={noop}
            onPickAddress={noop}
            onPickSaved={noop}
            onPickRecent={noop}
            onMap={noop}
            onSave={noop}
            onEditSaved={noop}
            {...s.props}
          />
        </div>
      ))}
      <div class="gal-f" data-theme={theme}>
        <h3>Guardar um lugar (gaveta)</h3>
        <SavePlaceSheet place={HALFELD} saved={[GUARDADO]} onSave={noop} onClose={noop} embedded />
      </div>
      <div class="gal-f" data-theme={theme}>
        <h3>Lugar guardado: renomear ou remover (gaveta)</h3>
        <EditPlaceSheet place={GUARDADO} saved={[GUARDADO]} onRename={noop} onRemove={noop} onClose={noop} embedded />
      </div>
    </>
  );
}

const Q = "?de=-21.76205254,-43.34960556&deNome=Av.+Bar%C3%A3o+do+Rio+Branco+2288&para=-21.73820496,-43.37425613&paraNome=Rodovi%C3%A1ria";
const got = (data: JourneyResponse): JourneyState => ({ ...EMPTY_STATE, data, receivedAt: Date.parse(data.generatedAt), lastAttemptAt: Date.parse(data.generatedAt) });

interface Scene {
  title: string;
  query: string;
  state: JourneyState;
  now?: number;
}

const scenes = (): Scene[] => [
  { title: "Começo", query: "", state: EMPTY_STATE },
  { title: "A espera da primeira busca", query: Q, state: { ...EMPTY_STATE, loading: true } },
  { title: "Resultado: um ponto de embarque", query: Q, state: got(one) },
  { title: "Resultado: três pontos de embarque, 81 linhas", query: Q + "&raioDe=400", state: got(three) },
  {
    title: "Incompleto",
    query: Q,
    state: {
      ...got({
        ...one,
        options: one.options.slice(0, 2),
        completeness: { complete: false, missingTrips: 40, failedStops: [], tripLimitReached: true },
      }),
      loading: true,
      incompleteRetries: 2,
    },
  },
  { title: "Nenhuma linha direta", query: Q, state: got({ ...one, options: [], boarding: { used: [], candidates: one.boarding.candidates } }) },
];

function Frames({ theme }: { theme: "light" | "dark" }) {
  return (
    <>
      {scenes().map((s) => (
        <div class="gal-f" data-theme={theme} key={s.title}>
          <h3>Explorar: {s.title}</h3>
          <ExploreView
            query={readExplore(s.query)}
            state={s.state}
            now={s.now ?? (s.state.data ? Date.parse(s.state.data.generatedAt) : Date.now())}
            online
            editing={null}
            recent={s.query === "" ? [{ name: "Centro", lat: 0, lng: 0 }, { name: "Rodoviária", lat: 1, lng: 1 }] : []}
            locating="idle"
            highlight="far"
            highlightHint="não sei onde você está"
            onEdit={noop}
            onPick={noop}
            onUseLocation={noop}
            onHighlight={noop}
            onRefresh={noop}
            onRadius={noop}
            onFromRadius={noop}
            onOpenLine={noop}
            onCloseLine={noop}
            onSave={noop}
            embedded
          />
        </div>
      ))}
      <FieldFrames theme={theme} />
    </>
  );
}

export function ExploreShowcase() {
  return (
    <>
      {(["light", "dark"] as const).map((theme) => (
        <div class="vit" key={theme}>
          <h2>Explorar, os estados ({theme === "light" ? "claro" : "escuro"})</h2>
          <div class="vit-gal">
            <Frames theme={theme} />
          </div>
        </div>
      ))}
    </>
  );
}

export function ExploreOverlay({ theme }: { theme: "light" | "dark" }) {
  return (
    <div class="gal">
      <Frames theme={theme} />
    </div>
  );
}
