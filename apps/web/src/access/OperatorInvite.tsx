import { useState } from "preact/hooks";
import { recheckAccess } from "../auth/Gate.tsx";
import { Banner, Button } from "../components/controls.tsx";
import { useOnline } from "../net/useOnline.ts";
import { acceptOperator, dayText } from "./access.ts";

/** O convite para ser operator: o que muda, e o botão que aceita. Só ele muda alguma coisa. */
export function OperatorInvite({ expiresAt, onLater }: { expiresAt: string; onLater?: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div class="op-invite">
      <p>Se aceitar, você entra sem ocupar vaga e passa a:</p>
      <ul>
        <li>aprovar, recusar e remover pessoas, e ver os e-mails delas;</li>
        <li>convidar com vaga reservada, e mudar as vagas e os convites;</li>
        <li>receber um e-mail quando houver pedido novo, no máximo um por hora.</li>
      </ul>
      <p>
        O que você fizer como operator fica no histórico por até 180 dias, com o seu e-mail. Os outros operators veem esse histórico. O convite
        vale até {dayText(expiresAt)}.
      </p>
      {error && <Banner kind="error">{error}</Banner>}
      <Button
        variant="primary"
        disabled={busy || !online}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await acceptOperator();
          if (!res.ok) setError(res.message);
          await recheckAccess();
          setBusy(false);
        }}
      >
        {busy ? "Aceitando…" : "Aceitar ser operator"}
      </Button>
      {onLater && (
        <Button disabled={busy} onClick={onLater}>
          Agora não
        </Button>
      )}
      {!online && <p>Para aceitar, conecte-se à internet.</p>}
    </div>
  );
}
