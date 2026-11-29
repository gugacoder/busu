/*
  A gaveta pequena de editar um trajeto (em Meus trajetos): renomear e remover.
  Remover pede confirmação aqui mesmo, antes de apagar. Desenho em docs/07-desenho-novo-trajeto.md.
*/
import { useState } from "preact/hooks";
import { Button } from "../components/controls.tsx";
import { Sheet } from "../components/sheet.tsx";
import type { SavedJourney } from "../journeys/saved.ts";

export function EditJourney({
  journey,
  onRename,
  onRemove,
  onClose,
  embedded = false,
}: {
  journey: SavedJourney;
  onRename: (nickname: string) => void;
  onRemove: () => void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [name, setName] = useState(journey.nickname);
  const [confirming, setConfirming] = useState(false);
  const clean = name.trim();

  return (
    <Sheet labelledBy="edit-title" onClose={onClose} embedded={embedded}>
      <div class="drw-head">
        <div>
          <h2 id="edit-title">Editar trajeto</h2>
          <small>
            {journey.origin.name} → {journey.destination.name}
          </small>
        </div>
        <Button inline data-close onClick={onClose}>
          Fechar
        </Button>
      </div>

      {!confirming && (
        <>
          <label class="fld">
            <span>O nome deste trajeto</span>
            <input
              type="text"
              value={name}
              maxLength={40}
              autocomplete="off"
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
            />
          </label>
          <Button variant="primary" disabled={clean === "" || clean === journey.nickname} onClick={() => onRename(clean)}>
            Guardar o nome
          </Button>
          <Button onClick={() => setConfirming(true)}>Remover este trajeto</Button>
        </>
      )}

      {confirming && (
        <div class="drw-confirm" role="alert">
          <p class="drw-p">
            <b>Remover "{journey.nickname}"?</b> Ele some de Meus trajetos. Não dá para desfazer.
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
