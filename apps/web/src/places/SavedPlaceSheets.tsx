/*
  As duas gavetas pequenas dos lugares guardados: guardar um lugar com um nome, e renomear ou
  remover um já guardado. Mesmo formato da gaveta de editar um trajeto (EditJourney.tsx).
*/
import { useState } from "preact/hooks";
import { Button } from "../components/controls.tsx";
import { Sheet } from "../components/sheet.tsx";
import { fold } from "../journeys/draft.ts";
import type { Place } from "../journeys/explore.ts";
import { cleanName, SAVED_NAME_HINTS, SAVED_NAME_MAX, type SavedPlace } from "./saved-places.ts";

const sameName = (a: string, b: string) => fold(a) === fold(b);

export function SavePlaceSheet({
  place,
  saved,
  onSave,
  onClose,
  embedded = false,
}: {
  /** O lugar que vai ser guardado (o nome dele é só para a pessoa saber de qual se trata). */
  place: Place;
  saved: readonly SavedPlace[];
  onSave: (name: string) => void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [name, setName] = useState("");
  const clean = cleanName(name);
  const taken = saved.find((p) => sameName(p.name, clean));

  return (
    <Sheet labelledBy="lugar-save-title" onClose={onClose} embedded={embedded}>
      <div class="drw-head">
        <div>
          <h2 id="lugar-save-title">Guardar este lugar</h2>
          <small>{place.name}</small>
        </div>
        <Button inline data-close onClick={onClose}>
          Fechar
        </Button>
      </div>
      <label class="fld">
        <span>O nome deste lugar</span>
        <input
          type="text"
          value={name}
          maxLength={SAVED_NAME_MAX}
          placeholder="ex.: Casa"
          autocomplete="off"
          {...(embedded ? {} : { "data-autofocus": true })}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
        />
      </label>
      <div class="nt-chips" role="group" aria-label="Sugestões de nome">
        {SAVED_NAME_HINTS.map((hint) => (
          <button type="button" class="chip" aria-pressed={sameName(clean, hint)} key={hint} onClick={() => setName(hint)}>
            {hint}
          </button>
        ))}
      </div>
      <p class="nt-note">
        {taken
          ? `Já existe "${taken.name}" guardado: guardar aqui troca o lugar dele por este.`
          : "Fica guardado neste aparelho e aparece primeiro nas sugestões."}
      </p>
      <Button variant="primary" disabled={clean === ""} onClick={() => onSave(clean)}>
        Guardar
      </Button>
    </Sheet>
  );
}

export function EditPlaceSheet({
  place,
  saved,
  onRename,
  onRemove,
  onClose,
  embedded = false,
}: {
  place: SavedPlace;
  saved: readonly SavedPlace[];
  onRename: (name: string) => void;
  onRemove: () => void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [name, setName] = useState(place.name);
  const [confirming, setConfirming] = useState(false);
  const clean = cleanName(name);
  const clash = saved.some((p) => sameName(p.name, clean) && !sameName(p.name, place.name));

  return (
    <Sheet labelledBy="lugar-edit-title" onClose={onClose} embedded={embedded}>
      <div class="drw-head">
        <div>
          <h2 id="lugar-edit-title">Lugar guardado</h2>
          <small>{place.name}</small>
        </div>
        <Button inline data-close onClick={onClose}>
          Fechar
        </Button>
      </div>

      {!confirming && (
        <>
          <label class="fld">
            <span>O nome deste lugar</span>
            <input type="text" value={name} maxLength={SAVED_NAME_MAX} autocomplete="off" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          {clash && <p class="nt-note">Já existe outro lugar guardado com esse nome.</p>}
          <Button variant="primary" disabled={clean === "" || clean === place.name || clash} onClick={() => onRename(clean)}>
            Guardar o nome
          </Button>
          <Button onClick={() => setConfirming(true)}>Remover este lugar</Button>
        </>
      )}

      {confirming && (
        <div class="drw-confirm" role="alert">
          <p class="drw-p">
            <b>Remover "{place.name}"?</b> Ele some dos lugares guardados. Os trajetos guardados não mudam.
          </p>
          <div class="two">
            <Button data-autofocus onClick={() => setConfirming(false)}>
              Não remover
            </Button>
            <Button class="danger" onClick={onRemove}>
              Remover
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
