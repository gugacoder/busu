/*
  SEM USO desde 29/11/2026. A entrada antiga do Explorar: a busca pelos nomes do cadastro dos ônibus
  (`/api/places/search`) e a escolha da "altura" de uma rua pelos pontos dela.
  O dono pediu a troca por endereço e mapa (docs/05-decisoes-do-dono.md, "O Explorar e a entrada
  por endereço"); quem faz esse papel agora é src/places/PlaceField.tsx.
  O código veio de Explore.tsx como estava, só com os tipos das propriedades separados, e fica aqui
  até o dono decidir se apaga. Nada importa este arquivo.
*/
import { useEffect, useState } from "preact/hooks";
import { getJson, type Remote, stopsNearUrl } from "../api/places.ts";
import type { PlaceResultDto, PlacesSearchResponse, StopNearDto, StopsNearResponse } from "../api/places-types.ts";
import { Banner, Button, Loading } from "../components/controls.tsx";
import { EmptyState } from "../components/page.tsx";
import { headsTo, houseNumber, type Place, placeTitle, stopSense, stopsAlongStreet } from "../journeys/explore.ts";
import { shortStopName } from "../journeys/view.ts";
import type { Field, Locating } from "./Explore.tsx";

/** Depois de escolher uma RUA no "de": os pontos dela, para dizer em que altura. */
export interface Heights {
  street: PlaceResultDto;
  loading: boolean;
  /** Na ordem geográfica ao longo da rua. */
  stops: StopNearDto[];
}

export function HeightPicker({
  heights,
  onPick,
  toName,
}: {
  heights: Heights;
  onPick: (stop: StopNearDto | null) => void;
  /** O destino, se já estiver escolhido: marca os pontos de onde alguma linha segue para lá. */
  toName: string | null;
}) {
  return (
    <div class="ex-ed">
      <div class="steph">
        <small>{heights.street.name}</small>
        <h2>Em que altura você está?</h2>
      </div>
      <p class="nt-note">
        Os pontos desta rua, na ordem em que ficam ao longo dela, com o sentido para onde os ônibus seguem em cada um (é o que separa os dois
        lados). Toque no mais perto de você.
      </p>
      {heights.loading && <Loading rows={3} />}
      {!heights.loading && heights.stops.length === 0 && (
        <EmptyState title="Não achei os pontos desta rua">Vou usar o meio dela como origem.</EmptyState>
      )}
      <div class="nt-list" role="group" aria-label="Pontos desta rua">
        {heights.stops.map((s) => {
          const n = houseNumber(s.name);
          const sense = stopSense(s);
          const serves = toName !== null && headsTo(s, toName);
          return (
            <button type="button" class="pick" key={s.id} aria-pressed={serves ? "true" : undefined} onClick={() => onPick(s)}>
              <span class="pick-b">
                <span class="pick-to">
                  <b>
                    {n !== null ? `nº ${n}` : shortStopName(s.name)}
                    {sense && <span class="pick-w"> · sentido {sense}</span>}
                  </b>
                </span>
                <span class="pick-a">
                  {s.neighborhood ? `${s.neighborhood} · ` : ""}
                  {s.lines.length === 1 ? "1 linha passa" : `${s.lines.length} linhas passam`}
                  {serves && ` · daqui há linha para ${toName}`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!heights.loading && <Button onClick={() => onPick(null)}>Não sei: usar o meio da rua</Button>}
    </div>
  );
}

export interface OldPlaceEditorProps {
  field: Field;
  typed: string;
  search: Remote<PlacesSearchResponse>;
  recent: readonly Place[];
  locating: Locating;
  onType: (text: string) => void;
  /** Um resultado da busca (com o tipo dele) ou um atalho usado há pouco. */
  onPick: (field: Field, place: Place, kind?: PlaceResultDto["kind"]) => void;
  onUseLocation: () => void;
}

export function PlaceEditor(p: OldPlaceEditorProps) {
  const { field, search } = p;
  return (
    <div class="ex-ed">
      {field === "de" && (
        <>
          <Button onClick={p.onUseLocation}>◎ Onde estou</Button>
          {p.locating === "asking" && <p class="nt-note">Procurando onde você está…</p>}
          {p.locating === "denied" && (
            <Banner kind="warn" title="A localização está bloqueada para este app.">
              Sem problema: busque o lugar pelo nome.
            </Banner>
          )}
          {p.locating === "unavailable" && (
            <Banner kind="warn" title="Não consegui achar onde você está.">
              Busque o lugar pelo nome.
            </Banner>
          )}
        </>
      )}
      <label class="fld">
        <span>{field === "de" ? "De onde: rua ou bairro" : "Para onde: rua, bairro ou fim de linha"}</span>
        <input
          type="search"
          value={p.typed}
          placeholder={field === "de" ? "ex.: Rio Branco" : "ex.: Rodoviária"}
          autocomplete="off"
          onInput={(e) => p.onType((e.target as HTMLInputElement).value)}
        />
      </label>
      <p class="nt-note">A busca pelo nome é um atalho e nem sempre acha: tente a rua, o bairro ou o nome de uma linha que vá para lá.</p>
      {search.loading && <Loading rows={2} />}
      {search.failure && (
        <Banner kind="error" title="Não consegui buscar os lugares." action={{ label: "Tentar de novo", onClick: search.retry }}>
          É o servidor do app.
        </Banner>
      )}
      {search.data && search.data.results.length === 0 && <EmptyState title="Nada com esse nome">Tente outra palavra.</EmptyState>}
      {search.data && search.data.results.length > 0 && (
        <div class="nt-list" role="group" aria-label="Lugares encontrados">
          {search.data.results.map((r: PlaceResultDto) => {
            const t = placeTitle(r);
            return (
              <button
                type="button"
                class="pick"
                key={`${r.kind}|${r.name}|${r.subtitle}|${r.lat}`}
                onClick={() => p.onPick(field, { name: r.name, lat: r.lat, lng: r.lng }, r.kind)}
              >
                <span class="pick-b">
                  <span class="pick-to">
                    <b>
                      {t.title}
                      {t.where && <span class="pick-w"> · {t.where}</span>}
                    </b>
                  </span>
                  <span class="pick-a">{t.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {p.recent.length > 0 && (
        <>
          <h3 class="nt-h">Usados há pouco</h3>
          <div class="nt-chips" role="group" aria-label="Lugares usados há pouco">
            {p.recent.map((r) => (
              <button type="button" class="chip" key={`${r.lat},${r.lng}`} onClick={() => p.onPick(field, r)}>
                {r.name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Os pontos de uma rua, para a pessoa dizer em que altura está. A busca devolve o meio da rua;
 * daí olho 600 m em volta e, das duas pontas do que achei, mais 600 m (rotas que não tocam a base).
 */
export function useStreetStops(street: PlaceResultDto | null): Heights | null {
  const [state, setState] = useState<Heights | null>(null);
  useEffect(() => {
    if (!street) {
      setState(null);
      return;
    }
    let alive = true;
    setState({ street, loading: true, stops: [] });
    void (async () => {
      const first = await getJson<StopsNearResponse>(stopsNearUrl(street, 600));
      let found = first.ok ? stopsAlongStreet(first.data.stops, street.name) : [];
      if (found.length >= 2) {
        const ends = [found[0]!, found[found.length - 1]!];
        const more = await Promise.all(ends.map((e) => getJson<StopsNearResponse>(stopsNearUrl(e, 600))));
        const all = [...found, ...more.flatMap((m) => (m.ok ? m.data.stops : []))];
        found = stopsAlongStreet(all, street.name);
      }
      if (alive) setState({ street, loading: false, stops: found });
    })();
    return () => {
      alive = false;
    };
  }, [street]);
  return street ? state : null;
}
