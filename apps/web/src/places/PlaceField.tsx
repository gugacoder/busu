/*
  A caixa de endereço: o jeito de dizer um lugar (de onde, para onde) no Explorar e no Novo trajeto.
  Três caminhos para chegar a uma coordenada: digitar um endereço (sugestões do OpenStreetMap, pelo
  servidor do app), apontar no mapa, ou tocar num lugar guardado ou usado há pouco.
  PlaceFieldView só desenha (é o que a vitrine mostra); PlaceField liga o desenho à busca, aos
  lugares guardados, às gavetas e ao mapa. O desenho está em docs/08-desenho-explorar.md.
*/
import { useEffect, useRef, useState } from "preact/hooks";
import { GEOCODE_DEBOUNCE_MS, GEOCODE_MIN_CHARS, geocodeUrl } from "../api/geocode.ts";
import type { GeocodeResponse, GeocodeResultDto } from "../api/geocode-types.ts";
import { type Remote, useRemote } from "../api/places.ts";
import { Banner, Button, Loading } from "../components/controls.tsx";
import { EmptyState } from "../components/page.tsx";
import type { Place } from "../journeys/explore.ts";
import { MapPicker } from "./MapPicker.tsx";
import { EditPlaceSheet, SavePlaceSheet } from "./SavedPlaceSheets.tsx";
import { matchSaved, removeSavedPlace, renameSavedPlace, savedAt, type SavedPlace, savePlace, useSavedPlaces } from "./saved-places.ts";

export type Locating = "idle" | "asking" | "denied" | "unavailable";

/**
 * Por onde o lugar veio: do endereço digitado, de um guardado, de um usado há pouco, do pino no
 * mapa, ou só ganhou nome (a coordenada é a mesma de antes).
 */
export type PickVia = "address" | "saved" | "recent" | "map" | "named";

/** O nome de um lugar que só tem o pino. */
export const MAP_PLACE_NAME = "Lugar no mapa";

const samePoint = (a: { lat: number; lng: number } | null, b: { lat: number; lng: number } | null) =>
  a !== null && b !== null && a.lat === b.lat && a.lng === b.lng;

function failureText(f: NonNullable<Remote<unknown>["failure"]>): string {
  if (f.reason === "network") return "Não consegui falar com o servidor do app. Pode ser a sua rede.";
  if (f.reason === "timeout") return "O servidor do app demorou demais para responder.";
  return f.message ?? "O serviço de endereços (OpenStreetMap) não respondeu.";
}

export interface PlaceFieldViewProps {
  /** Único na tela: liga o rótulo ao campo. */
  id: string;
  /** "De onde", "Para onde". */
  label: string;
  placeholder?: string;
  value: Place | null;
  /** Com a caixa aberta, as sugestões aparecem embaixo dela. */
  open: boolean;
  online: boolean;
  /** O que a pessoa está digitando; null = ainda não mexeu (a caixa mostra o lugar atual). */
  typed: string | null;
  /** A busca de endereços do que foi digitado. */
  suggestions: Remote<GeocodeResponse>;
  /** A digitação ainda não parou: a busca vai sair. */
  waiting?: boolean;
  saved: readonly SavedPlace[];
  recent: readonly Place[];
  /** O lugar atual é uma rua inteira: a tela oferece ajustar a altura no mapa. */
  streetHint?: boolean;
  /** Só na origem: o atalho "onde estou" e o que aconteceu com o pedido de localização. */
  onUseLocation?: (() => void) | undefined;
  locating?: Locating | undefined;
  onOpen: () => void;
  onClose: () => void;
  onType: (text: string) => void;
  onPickAddress: (result: GeocodeResultDto) => void;
  onPickSaved: (place: SavedPlace) => void;
  onPickRecent: (place: Place) => void;
  onMap: () => void;
  /** Guardar o lugar atual com um nome. */
  onSave: () => void;
  /** Renomear ou remover um lugar guardado. */
  onEditSaved: (place: SavedPlace) => void;
}

export function PlaceFieldView(p: PlaceFieldViewProps) {
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const inputId = `lugar-${p.id}`;
  const shown = p.open ? (p.typed ?? p.value?.name ?? "") : (p.value?.name ?? "");
  const query = (p.typed ?? "").trim();
  const current = savedAt(p.saved, p.value);
  const matches = matchSaved(p.saved, query);
  const recent = p.recent.filter((r) => !savedAt(p.saved, r));
  const searching = query.length >= GEOCODE_MIN_CHARS;
  const results = p.suggestions.data?.results ?? null;
  // uma rua inteira foi escolhida: o botão do mapa vira o convite para dizer a altura
  const adjust = !p.open && p.streetHint === true && p.value !== null;

  // quando a caixa abre sozinha (escolhi o "de", falta o "para"), o cursor já vai para ela;
  // na primeira pintura não: ninguém pediu o teclado ainda
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (p.open && document.activeElement !== input.current) input.current?.focus();
  }, [p.open]);

  return (
    <div class={p.open ? "pf open" : "pf"}>
      <label class="pf-l" for={inputId}>
        {p.label}
      </label>
      <div class="pf-box">
        <input
          id={inputId}
          ref={input}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autocomplete="off"
          autocorrect="off"
          spellcheck={false}
          value={shown}
          placeholder={p.placeholder ?? "Rua, número ou nome do lugar"}
          onFocus={(e) => {
            if (!p.open) p.onOpen();
            // o texto atual fica selecionado: digitar troca, sem precisar apagar
            (e.target as HTMLInputElement).select();
          }}
          onInput={(e) => {
            if (!p.open) p.onOpen();
            p.onType((e.target as HTMLInputElement).value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && p.open && p.value) {
              e.preventDefault();
              p.onClose();
            }
          }}
        />
        {p.open && shown !== "" && (
          <button
            type="button"
            class="pf-in"
            aria-label={`${p.label}: limpar o texto`}
            onClick={() => {
              p.onType("");
              input.current?.focus();
            }}
          >
            <span aria-hidden="true">✕</span>
            limpar
          </button>
        )}
        <button
          type="button"
          class={adjust ? "pf-in hot" : "pf-in"}
          aria-haspopup="dialog"
          aria-label={`${p.label}: ${p.value ? "ajustar" : "apontar"} no mapa`}
          onClick={p.onMap}
        >
          <span aria-hidden="true">⌖</span>
          {adjust ? "ajustar" : "mapa"}
        </button>
        {!p.open &&
          p.value &&
          (current ? (
            <button
              type="button"
              class="pf-in on"
              aria-haspopup="dialog"
              aria-label={`${p.label}: lugar guardado como ${current.name}. Renomear ou remover`}
              onClick={() => p.onEditSaved(current)}
            >
              <span aria-hidden="true">★</span>
              guardado
            </button>
          ) : (
            <button type="button" class="pf-in" aria-haspopup="dialog" aria-label={`${p.label}: guardar este lugar com um nome`} onClick={p.onSave}>
              <span aria-hidden="true">☆</span>
              guardar
            </button>
          ))}
      </div>

      {adjust && <p class="pf-hint">É o meio da rua. Toque em “ajustar” para acertar a altura no mapa.</p>}

      {p.open && (
        <div class="pf-panel">
          {p.onUseLocation && <Button onClick={p.onUseLocation}>◎ Onde estou</Button>}
          {p.locating === "asking" && <p class="nt-note">Procurando onde você está…</p>}
          {p.locating === "denied" && (
            <Banner kind="warn" title="A localização está bloqueada para este app.">
              Sem problema: digite o endereço ou aponte no mapa.
            </Banner>
          )}
          {p.locating === "unavailable" && (
            <Banner kind="warn" title="Não consegui achar onde você está.">
              Digite o endereço ou aponte no mapa.
            </Banner>
          )}

          {matches.length > 0 && (
            <>
              <h3 class="nt-h">Lugares guardados</h3>
              <div class="nt-list" role="group" aria-label="Lugares guardados">
                {matches.map((s) => (
                  <div class="pf-saved" key={s.name}>
                    <button type="button" class="pick" onClick={() => p.onPickSaved(s)}>
                      <span class="pick-b">
                        <span class="pick-to">
                          <b>★ {s.name}</b>
                        </span>
                      </span>
                    </button>
                    <button type="button" class="pf-edit" aria-haspopup="dialog" aria-label={`Renomear ou remover ${s.name}`} onClick={() => p.onEditSaved(s)}>
                      editar
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {query === "" && <p class="nt-note">Digite a rua (com o número, se souber) ou o nome de um lugar. Se não achar, aponte no mapa.</p>}
          {query !== "" && !searching && <p class="nt-note">Digite pelo menos {GEOCODE_MIN_CHARS} letras.</p>}
          {searching && !p.online && (
            <p class="nt-off" role="status">
              Sem rede: não dá para buscar endereços agora.
            </p>
          )}
          {searching && p.online && (
            <>
              {(p.waiting || p.suggestions.loading) && <Loading rows={2} />}
              {!p.waiting && p.suggestions.failure && (
                <>
                  <Banner kind="error" title="Não consegui buscar endereços." action={{ label: "Tentar de novo", onClick: p.suggestions.retry }}>
                    {failureText(p.suggestions.failure)}
                  </Banner>
                  <Button onClick={p.onMap}>⌖ Apontar no mapa</Button>
                </>
              )}
              {!p.waiting && results && results.length === 0 && (
                <>
                  <EmptyState title="Não achei esse endereço">Tente só o nome da rua, sem o número. Ou aponte no mapa.</EmptyState>
                  <Button onClick={p.onMap}>⌖ Apontar no mapa</Button>
                </>
              )}
              {!p.waiting && results && results.length > 0 && (
                <>
                  <div class="nt-list" role="group" aria-label="Endereços encontrados">
                    {results.map((r) => (
                      <button type="button" class="pick" key={`${r.kind}|${r.title}|${r.subtitle}`} onClick={() => p.onPickAddress(r)}>
                        <span class="pick-b">
                          <span class="pick-to">
                            <b>{r.title}</b>
                          </span>
                          <span class="pick-a">{r.subtitle}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <p class="pf-osm">
                    Endereços: ©{" "}
                    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
                      colaboradores do OpenStreetMap
                    </a>
                  </p>
                </>
              )}
            </>
          )}

          {query === "" && recent.length > 0 && (
            <>
              <h3 class="nt-h">Usados há pouco</h3>
              <div class="nt-chips" role="group" aria-label="Lugares usados há pouco">
                {recent.map((r) => (
                  <button type="button" class="chip" key={`${r.lat},${r.lng}`} onClick={() => p.onPickRecent(r)}>
                    {r.name}
                  </button>
                ))}
              </div>
            </>
          )}

          {p.value && <Button onClick={p.onClose}>Cancelar: manter {p.value.name}</Button>}
        </div>
      )}
    </div>
  );
}

export interface PlaceFieldProps {
  id: string;
  label: string;
  placeholder?: string;
  value: Place | null;
  open: boolean;
  online: boolean;
  recent: readonly Place[];
  /** O raio em que o app procura pontos de ônibus em volta deste lugar (o círculo do mapa). */
  radiusM: number;
  onOpen: () => void;
  onClose: () => void;
  /** Um lugar novo para esta caixa. Com `via: "named"`, a coordenada é a de antes e só o nome mudou. */
  onPick: (place: Place, via: PickVia) => void;
  onUseLocation?: () => void;
  locating?: Locating;
}

export function PlaceField(p: PlaceFieldProps) {
  const saved = useSavedPlaces();
  const [typed, setTyped] = useState<string | null>(null);
  const [wanted, setWanted] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<SavedPlace | null>(null);
  /** A coordenada da última RUA escolhida aqui (para oferecer o ajuste no mapa enquanto ela for o lugar). */
  const [street, setStreet] = useState<{ lat: number; lng: number } | null>(null);

  // fechou a caixa: o que estava digitado não fica para a próxima vez
  useEffect(() => {
    if (!p.open) {
      setTyped(null);
      setWanted("");
    }
  }, [p.open]);

  // o que se digita só vai para o servidor depois de uma pausa
  const text = (typed ?? "").trim();
  useEffect(() => {
    if (text === wanted) return;
    const id = setTimeout(() => setWanted(text), GEOCODE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text, wanted]);

  const suggestions = useRemote<GeocodeResponse>(p.open && p.online && wanted.length >= GEOCODE_MIN_CHARS ? geocodeUrl(wanted) : null);

  return (
    <>
      <PlaceFieldView
        id={p.id}
        label={p.label}
        {...(p.placeholder !== undefined ? { placeholder: p.placeholder } : {})}
        value={p.value}
        open={p.open}
        online={p.online}
        typed={typed}
        suggestions={suggestions}
        waiting={text !== wanted}
        saved={saved}
        recent={p.recent}
        streetHint={samePoint(street, p.value)}
        onUseLocation={p.onUseLocation}
        locating={p.locating}
        onOpen={p.onOpen}
        onClose={p.onClose}
        onType={setTyped}
        onPickAddress={(r) => {
          setStreet(r.kind === "street" ? { lat: r.lat, lng: r.lng } : null);
          p.onPick({ name: r.title, lat: r.lat, lng: r.lng }, "address");
        }}
        onPickSaved={(s) => p.onPick({ name: s.name, lat: s.lat, lng: s.lng }, "saved")}
        onPickRecent={(r) => p.onPick({ name: r.name, lat: r.lat, lng: r.lng }, "recent")}
        onMap={() => setMapOpen(true)}
        onSave={() => setSaving(true)}
        onEditSaved={setEditing}
      />

      {mapOpen && (
        <MapPicker
          label={p.label}
          initial={p.value ? { lat: p.value.lat, lng: p.value.lng } : null}
          radiusM={p.radiusM}
          onClose={() => setMapOpen(false)}
          onConfirm={(at) => {
            setMapOpen(false);
            // o pino no mesmo lugar não muda nada; movido, o nome continua (ainda é "a Rua Halfeld", só que na altura certa)
            if (samePoint(at, p.value)) return;
            p.onPick({ name: p.value?.name ?? MAP_PLACE_NAME, lat: at.lat, lng: at.lng }, "map");
          }}
        />
      )}

      {saving && p.value && (
        <SavePlaceSheet
          place={p.value}
          saved={saved}
          onClose={() => setSaving(false)}
          onSave={(name) => {
            const kept = savePlace(name, p.value!).find((s) => samePoint(s, p.value));
            setSaving(false);
            if (kept) p.onPick({ name: kept.name, lat: kept.lat, lng: kept.lng }, "named");
          }}
        />
      )}

      {editing && (
        <EditPlaceSheet
          place={editing}
          saved={saved}
          onClose={() => setEditing(null)}
          onRename={(name) => {
            const renamed = renameSavedPlace(editing.name, name).find((s) => samePoint(s, editing));
            setEditing(null);
            // se é o lugar que está na caixa, a caixa acompanha o nome novo
            if (renamed && samePoint(renamed, p.value)) p.onPick({ name: renamed.name, lat: renamed.lat, lng: renamed.lng }, "named");
          }}
          onRemove={() => {
            removeSavedPlace(editing.name);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
