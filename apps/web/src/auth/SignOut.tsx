import { useState } from "preact/hooks";
import { Button } from "../components/controls.tsx";
import { Confirm } from "../components/confirm.tsx";
import { signOut } from "./Gate.tsx";

/**
 * "Sair" e "Sair de todos os aparelhos" (este com confirmação). Se o servidor não guarda as mudanças
 * pendentes, explica por quê e oferece sair mesmo assim, dizendo o que se perde.
 */
export function SignOutButtons() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  /** O que impediu de guardar, e de que saída se tratava. */
  const [unsaved, setUnsaved] = useState<{ message: string; everywhere: boolean } | null>(null);

  /** Devolve a mensagem de erro, ou `null` se saiu (a tela de entrada já tomou o lugar desta) ou se vai perguntar. */
  async function out(everywhere: boolean): Promise<string | null> {
    const res = await signOut({ everywhere });
    if (res.ok) return null;
    if (!res.unsaved) return res.message;
    setAsking(false);
    setUnsaved({ message: res.message, everywhere });
    return null;
  }

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div class="signout">
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            setError(await out(false));
            setBusy(false);
          }}
        >
          {busy ? "Saindo…" : "Sair"}
        </Button>
        <Button disabled={busy} onClick={() => setAsking(true)}>
          Sair de todos os aparelhos
        </Button>
      </div>
      {asking && (
        <Confirm
          title="Sair de todos os aparelhos?"
          action="Sair de todos"
          busyLabel="Saindo…"
          onClose={() => setAsking(false)}
          onConfirm={() => out(true)}
        >
          <p>
            Todas as sessões da sua conta acabam, inclusive esta. Para usar de novo, cada aparelho precisa de um código novo. A cópia dos dados
            nos outros aparelhos continua neles até alguém entrar e tocar em “Sair”.
          </p>
        </Confirm>
      )}
      {unsaved && (
        <Confirm
          title="Sair sem guardar as mudanças?"
          action="Sair e perder as mudanças"
          busyLabel="Saindo…"
          onClose={() => setUnsaved(null)}
          onConfirm={async () => {
            const res = await signOut({ everywhere: unsaved.everywhere, discard: true });
            return res.ok ? null : res.message;
          }}
        >
          <p>{unsaved.message}</p>
          <p>
            Se sair agora, <b>você perde o que mudou neste aparelho e ainda não foi guardado</b> (trajetos e lugares novos, editados ou
            apagados, e o tema). O que já estava na conta continua lá.
          </p>
        </Confirm>
      )}
    </>
  );
}
