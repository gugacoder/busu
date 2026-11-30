import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { Banner, Button } from "./controls.tsx";
import { Sheet } from "./sheet.tsx";

/**
 * Pergunta antes de uma ação difícil de desfazer. No celular sobe de baixo; nas telas maiores é um diálogo
 * no centro. O foco começa em "Voltar". `onConfirm` devolve a mensagem de erro, ou `null` se deu certo.
 */
export function Confirm({
  title,
  action,
  busyLabel,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  /** O rótulo do botão que confirma. */
  action: string;
  busyLabel?: string;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
  children?: ComponentChildren;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Sheet labelledBy={id} onClose={close} class="dlg">
      <h2 id={id}>{title}</h2>
      {children}
      {error && <Banner kind="error">{error}</Banner>}
      <div class="dlg-actions">
        <Button data-autofocus disabled={busy} onClick={close}>
          Voltar
        </Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const message = await onConfirm();
            setBusy(false);
            if (message !== null) setError(message);
          }}
        >
          {busy ? (busyLabel ?? "Um instante…") : action}
        </Button>
      </div>
    </Sheet>
  );
}
