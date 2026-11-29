/*
  Vitrine de Novo trajeto (só em desenvolvimento): cada passo e cada estado, com respostas reais
  gravadas do servidor (as mesmas dos testes).
  /vitrine?galeria=light&so=novo   cobre a janela com todos os quadros.
*/
import type { Remote } from "../api/places.ts";
import type { DestinationsResponse, StopsNearResponse } from "../api/places-types.ts";
import { type Draft, readDraft } from "../journeys/draft.ts";
import { SAMPLE_JOURNEYS } from "../journeys/sample-data.ts";
import destinationsJson from "../../test/fixtures/places/destinations-path-28325262.json";
import nearJson from "../../test/fixtures/places/stops-near-riani.json";
import { EditJourney } from "./EditJourney.tsx";
import { type Locating, NewRouteView } from "./NewRoute.tsx";

const near = nearJson as unknown as StopsNearResponse;
const destinations = destinationsJson as unknown as DestinationsResponse;

const noop = () => {};
const idle = <T,>(): Remote<T> => ({ loading: false, data: null, failure: null, retry: noop });
const ok = <T,>(data: T): Remote<T> => ({ loading: false, data, failure: null, retry: noop });
const loading = <T,>(): Remote<T> => ({ loading: true, data: null, failure: null, retry: noop });
const failed = <T,>(): Remote<T> => ({ loading: false, data: null, failure: { ok: false, reason: "network" }, retry: noop });

const AT = "modo=aqui&at=-21.66901207,-43.30947113";
const PTS = `${AT}&pts=28325262`;

interface Scene {
  title: string;
  query: string;
  online?: boolean;
  locating?: Locating;
  placeOpen?: boolean;
  stops?: Remote<StopsNearResponse>;
  destinations?: Remote<DestinationsResponse>;
}

const scenes = (): Scene[] => [
  { title: "Passo 1: o começo", query: "" },
  { title: "Passo 1: os pontos perto, um já marcado", query: `?passo=de-onde&${PTS}`, stops: ok(near) },
  { title: "Passo 1: procurando os pontos", query: `?passo=de-onde&${AT}`, stops: loading() },
  {
    title: "Passo 1: nenhum ponto a 150 m",
    query: "?passo=de-onde&modo=aqui&at=-21.5,-43",
    stops: ok({ at: { lat: -21.5, lng: -43 }, radiusM: 150, stops: [] }),
  },
  { title: "Passo 1: localização negada", query: "?passo=de-onde&modo=busca", locating: "denied" },
  // os estados da caixa de endereço (sugestões, nada achado, erro) estão na vitrine do Explorar
  { title: "Passo 1: a caixa de endereço aberta", query: "?passo=de-onde&modo=busca", placeOpen: true },
  {
    title: "Passo 1: saída dita por endereço, com os pontos em volta",
    query: "?passo=de-onde&modo=busca&q=Rua+Orlando+Riani&at=-21.66901207,-43.30947113&raio=300",
    stops: ok(near),
  },
  { title: "Passo 1: servidor fora do ar", query: `?passo=de-onde&${AT}`, stops: failed() },
  { title: "Passo 1: sem rede", query: "", online: false },
  { title: "Passo 2: para onde", query: `?passo=para-onde&${PTS}&dest=centro`, stops: ok(near), destinations: ok(destinations) },
  { title: "Passo 3: as linhas", query: `?passo=linhas&${PTS}&dest=centro&fora=109`, stops: ok(near), destinations: ok(destinations) },
  { title: "Passo 4: o nome", query: `?passo=nome&${PTS}&dest=centro&fora=109`, stops: ok(near), destinations: ok(destinations) },
  {
    title: "Passo 5: confirmar",
    query: `?passo=confirmar&${PTS}&dest=centro&fora=109&nome=Descendo`,
    stops: ok(near),
    destinations: ok(destinations),
  },
];

function Frame({ scene, theme }: { scene: Scene; theme: "light" | "dark" }) {
  const draft: Draft = readDraft(scene.query);
  return (
    <div class="gal-f" data-theme={theme}>
      <h3>{scene.title}</h3>
      <NewRouteView
        draft={draft}
        online={scene.online ?? true}
        locating={scene.locating ?? "idle"}
        placeOpen={scene.placeOpen ?? false}
        recent={[]}
        stops={scene.stops ?? idle()}
        destinations={scene.destinations ?? idle()}
        onUseLocation={noop}
        onPlaceOpen={noop}
        onPickPlace={noop}
        onAddressDest={noop}
        onToggleStop={noop}
        onRadius={noop}
        onPickDest={noop}
        onPickStreet={noop}
        onToggleLine={noop}
        onName={noop}
        onNext={noop}
        onBack={noop}
        onSave={noop}
        embedded
      />
    </div>
  );
}

function EditFrame({ theme }: { theme: "light" | "dark" }) {
  return (
    <div class="gal-f" data-theme={theme}>
      <h3>Editar um trajeto (gaveta)</h3>
      <EditJourney journey={SAMPLE_JOURNEYS[0]!} onRename={noop} onRemove={noop} onClose={noop} embedded />
    </div>
  );
}

function Frames({ theme }: { theme: "light" | "dark" }) {
  return (
    <>
      {scenes().map((s) => (
        <Frame key={s.title} scene={s} theme={theme} />
      ))}
      <EditFrame theme={theme} />
    </>
  );
}

export function NewRouteShowcase() {
  return (
    <>
      {(["light", "dark"] as const).map((theme) => (
        <div class="vit" key={theme}>
          <h2>Novo trajeto, cada passo e cada estado ({theme === "light" ? "claro" : "escuro"})</h2>
          <div class="vit-gal">
            <Frames theme={theme} />
          </div>
        </div>
      ))}
    </>
  );
}

export function NewRouteOverlay({ theme }: { theme: "light" | "dark" }) {
  return (
    <div class="gal">
      <Frames theme={theme} />
    </div>
  );
}
