/*
  Vitrine de Meus trajetos (só em desenvolvimento): a tela inteira em cada estado, com dado de exemplo.
  /vitrine              mostra as duas fileiras (claro e escuro), roláveis para o lado.
  /vitrine?galeria=light (ou dark)  cobre a janela com todos os quadros, para olhar de uma vez.
  /vitrine?galeria=dark&so=gaveta   só os quadros cujo título contém "gaveta".
*/
import { EMPTY_STATE, type JourneyState, type JourneyStates } from "../journeys/controller.ts";
import type { LocationStatus } from "../journeys/geo.ts";
import {
  at,
  option,
  response,
  SAMPLE_JOURNEYS,
  SAMPLE_NOW,
  sampleEnded,
  sampleReal,
  sampleTable,
  tableDep,
} from "../journeys/sample-data.ts";
import type { SavedJourney } from "../journeys/saved.ts";
import type { Highlight } from "../journeys/view.ts";
import { MyRoutesView } from "./MyRoutes.tsx";

const ok = (data: JourneyState["data"], receivedAt: number): JourneyState => ({
  ...EMPTY_STATE,
  data,
  receivedAt,
  lastAttemptAt: receivedAt,
});
const back = (generatedAt: number) =>
  response([option({ number: "151", name: "Filgueiras", deps: [tableDep(at("15:05")), tableDep(at("23:05"))] })], { generatedAt });

interface Scene {
  title: string;
  journeys?: readonly SavedJourney[];
  states: JourneyStates;
  now: number;
  online?: boolean;
  highlight?: Highlight;
  hint?: string;
  location?: LocationStatus;
  /** A linha com a gaveta aberta. */
  openLine?: string;
}

const MIN = 60_000;
const both = (main: JourneyState, now = SAMPLE_NOW): JourneyStates => ({ descendo: main, voltando: ok(back(now), now) });

/** Função, e não constante: assim nada disto é montado (nem vai para o pacote) fora da vitrine. */
export const scenes = (): Scene[] => [
  { title: "Longe do ponto, com ônibus de verdade", states: both(ok(sampleReal(), SAMPLE_NOW)), now: SAMPLE_NOW },
  {
    title: "No ponto, com ônibus de verdade",
    states: both(ok(sampleReal(), SAMPLE_NOW)),
    now: SAMPLE_NOW,
    highlight: "at",
    hint: "você está a 20 m dele",
  },
  { title: "Só tabela (21:24)", states: both(ok(sampleTable(), at("21:24")), at("21:24")), now: at("21:24") },
  {
    title: "Sem localização: o convite",
    states: both(ok(sampleReal(), SAMPLE_NOW)),
    now: SAMPLE_NOW,
    location: "idle",
    hint: "não sei onde você está",
  },
  {
    title: "Carregando",
    states: { descendo: { ...EMPTY_STATE, loading: true }, voltando: { ...EMPTY_STATE, loading: true } },
    now: SAMPLE_NOW,
  },
  { title: "Vazio", journeys: [], states: {}, now: SAMPLE_NOW },
  {
    title: "Erro, sem dado nenhum",
    states: {
      descendo: { ...EMPTY_STATE, failure: { ok: false, reason: "network" }, lastAttemptAt: SAMPLE_NOW },
      voltando: { ...EMPTY_STATE, failure: { ok: false, reason: "network" }, lastAttemptAt: SAMPLE_NOW },
    },
    now: SAMPLE_NOW,
  },
  {
    title: "Erro, com o dado de 7 min atrás",
    states: both({ ...ok(sampleReal(), SAMPLE_NOW), failure: { ok: false, reason: "server", status: 500 } }),
    now: SAMPLE_NOW + 7 * MIN,
  },
  {
    title: "Sem rede, dado de 3 min atrás",
    states: both({ ...ok(sampleReal(), SAMPLE_NOW), fromCache: true }),
    now: SAMPLE_NOW + 3 * MIN,
    online: false,
  },
  {
    title: "Resultado incompleto",
    states: both(
      ok(
        response(
          [option({ number: "151", name: "Filgueiras", deps: [tableDep(at("14:10")), tableDep(at("21:53"))] })],
          { complete: false },
        ),
        SAMPLE_NOW,
      ),
    ),
    now: SAMPLE_NOW,
  },
  {
    title: "A base da cidade falhou (dado de reserva)",
    states: both(ok({ ...sampleReal(), freshness: { oldestLiveAgeSeconds: 40, anyStale: true } }, SAMPLE_NOW)),
    now: SAMPLE_NOW,
  },
  { title: "Acabou por hoje (22:40)", states: both(ok(sampleEnded(), at("22:40")), at("22:40")), now: at("22:40") },
  {
    title: "Mais de 5 linhas",
    states: both(
      ok(
        response(
          ["101", "103", "105", "109", "151", "160", "170"].map((n, i) =>
            option({ number: n, name: "Centro / Filgueiras", deps: [tableDep(at("14:" + String(10 + 4 * i))), tableDep(at("17:" + String(10 + i)))] }),
          ),
        ),
        SAMPLE_NOW,
      ),
    ),
    now: SAMPLE_NOW,
  },
  { title: "Gaveta: ônibus de verdade", states: both(ok(sampleReal(), SAMPLE_NOW)), now: SAMPLE_NOW, openLine: "151" },
  { title: "Gaveta: só tabela, linha nova", states: both(ok(sampleReal(), SAMPLE_NOW)), now: SAMPLE_NOW, openLine: "103" },
  {
    title: "Gaveta: dado de 3 min atrás",
    states: both(ok(sampleReal(), SAMPLE_NOW)),
    now: SAMPLE_NOW + 3 * MIN,
    openLine: "151",
  },
  {
    title: "Gaveta: sem rede, ônibus sem sinal",
    states: both({ ...ok(sampleReal(), SAMPLE_NOW), fromCache: true }),
    now: SAMPLE_NOW + 7 * MIN,
    online: false,
    openLine: "105",
  },
];

const noop = () => {};

function Frame({ scene, theme }: { scene: Scene; theme: "light" | "dark" }) {
  return (
    <div class="gal-f" data-theme={theme}>
      <h3>{scene.title}</h3>
      <MyRoutesView
        journeys={scene.journeys ?? SAMPLE_JOURNEYS}
        selectedId="descendo"
        states={scene.states}
        now={scene.now}
        online={scene.online ?? true}
        highlight={scene.highlight ?? "far"}
        highlightHint={scene.hint ?? "você está a 650 m dele"}
        location={scene.location ?? "on"}
        onHighlight={noop}
        onAskLocation={noop}
        onSelect={noop}
        onRefresh={noop}
        onOriginRadius={noop}
        openLine={scene.openLine ?? null}
        embedded
      />
    </div>
  );
}

/** Dentro da vitrine: uma fileira por tema. */
export function JourneysShowcase() {
  return (
    <>
      {(["light", "dark"] as const).map((theme) => (
        <div class="vit" key={theme}>
          <h2>Meus trajetos, a tela inteira em cada estado ({theme === "light" ? "claro" : "escuro"})</h2>
          <div class="vit-gal">
            {scenes().map((s) => (
              <Frame key={s.title} scene={s} theme={theme} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/** Cobrindo a janela: todos os quadros de um tema, lado a lado. */
export function JourneysOverlay({ theme, only }: { theme: "light" | "dark"; only?: string | null }) {
  const wanted = (only ?? "").toLowerCase();
  return (
    <div class="gal">
      {scenes()
        .filter((s) => s.title.toLowerCase().includes(wanted))
        .map((s) => (
        <Frame key={s.title} scene={s} theme={theme} />
      ))}
    </div>
  );
}
