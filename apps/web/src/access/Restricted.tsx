/*
  As telas de quem tem sessão e não tem acesso: na fila, recusado, removido ou sem pedido. Daqui só se vê
  a própria situação, e dá para cancelar o pedido, aceitar ser operator ou sair.
  Usam o cartão da tela de entrada (src/styles/auth.css), com o mesmo desenho em cada largura.
*/
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { recheckAccess } from "../auth/Gate.tsx";
import { DeleteAccountContact, PrivacyNotice } from "../auth/Privacy.tsx";
import { SignOutButtons } from "../auth/SignOut.tsx";
import { Banner, Button } from "../components/controls.tsx";
import { Confirm } from "../components/confirm.tsx";
import { useOnline } from "../net/useOnline.ts";
import { cancelRequest, dayText, requestAccess } from "./access.ts";
import { OperatorInvite } from "./OperatorInvite.tsx";
import type { AccessInfo } from "./types.ts";

/** A marca e o cartão. O título recebe o foco quando a situação muda. */
function Card({ title, children }: { title: string; children: ComponentChildren }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  return (
    <main class="login">
      <div class="login-card">
        <div class="login-logo small">
          <img class="brand-light" src="/logo-v-light.svg" alt="Busu" />
          <img class="brand-dark" src="/logo-v-dark.svg" alt="Busu" />
        </div>
        <div class="login-form">
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {children}
        </div>
        <PrivacyNotice />
      </div>
    </main>
  );
}

const TITLES: Record<AccessInfo["status"], string> = {
  active: "Abrindo o Busu",
  pending: "Seu pedido foi recebido",
  refused: "Seu pedido foi recusado",
  removed: "Seu acesso foi removido",
  none: "Peça acesso ao Busu",
};

function PendingText({ access }: { access: AccessInfo }) {
  return (
    <>
      <p class="login-lead">
        {access.waitingSeat
          ? access.invited
            ? "Você foi convidado, mas não há vaga para entrar direto agora. Seu pedido está esperando vaga."
            : "Seu pedido está esperando vaga."
          : "O Busu tem vagas limitadas. Uma pessoa vai ver o seu pedido."}{" "}
        Quando for aprovado, você recebe um e-mail e o app abre aqui mesmo.
      </p>
      <p class="login-note">
        {access.expiresAt && <>Sem resposta, o pedido vence em {dayText(access.expiresAt)}. </>}
        Até a aprovação, nenhum trajeto ou lugar deste aparelho é enviado.
      </p>
    </>
  );
}

export function RestrictedScreen({ email, access }: { email: string; access: AccessInfo }) {
  const online = useOnline();
  const { status } = access;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [later, setLater] = useState(false);
  useEffect(() => setMessage(null), [status]);

  async function run(work: () => Promise<{ error: boolean; text: string } | null>) {
    setBusy(true);
    setMessage(null);
    setMessage(await work());
    setBusy(false);
  }

  const who = (
    <p class="login-lead">
      Você entrou como <b>{email}</b>.
    </p>
  );

  if (access.operatorInvite && !later) {
    return (
      <Card title="Convite para ser operator">
        {who}
        <OperatorInvite expiresAt={access.operatorInvite.expiresAt} onLater={() => setLater(true)} />
      </Card>
    );
  }

  return (
    <Card title={TITLES[status]}>
      {who}
      {status === "pending" && <PendingText access={access} />}
      {status === "refused" && (
        <p class="login-lead">Um operator do Busu recusou o seu pedido. Para pedir de novo, um operator precisa liberar o seu e-mail.</p>
      )}
      {status === "removed" && (
        <p class="login-lead">
          Um operator do Busu retirou o seu acesso, e a cópia dos dados da sua conta neste aparelho foi apagada. O que está guardado na conta
          continua no servidor. <DeleteAccountContact />
        </p>
      )}
      {status === "none" && (
        <p class="login-lead">Você não tem um pedido aberto. Se pedir acesso, seu e-mail fica na fila até uma pessoa responder.</p>
      )}

      {!online && <Banner title="Sem internet.">Conecte-se para ver se algo mudou.</Banner>}
      {message && (message.error ? <Banner kind="error">{message.text}</Banner> : <p role="status">{message.text}</p>)}

      {status === "none" && (
        <Button
          variant="primary"
          disabled={busy || !online}
          onClick={() =>
            void run(async () => {
              const res = await requestAccess();
              if (!res.ok) return { error: true, text: res.message };
              await recheckAccess();
              return null;
            })
          }
        >
          {busy ? "Pedindo…" : "Pedir acesso"}
        </Button>
      )}
      {status === "pending" && (
        <>
          <Button
            variant="primary"
            disabled={busy || !online}
            onClick={() =>
              void run(async () => {
                await recheckAccess();
                return { error: false, text: "Ainda sem resposta. Esta tela confere sozinha de tempos em tempos." };
              })
            }
          >
            {busy ? "Conferindo…" : "Conferir agora"}
          </Button>
          <Button disabled={busy || !online} onClick={() => setCancelling(true)}>
            Cancelar pedido
          </Button>
        </>
      )}
      {access.operatorInvite && <Button onClick={() => setLater(false)}>Ver convite para ser operator</Button>}
      <SignOutButtons />

      {cancelling && (
        <Confirm
          title="Cancelar o pedido?"
          action="Cancelar pedido"
          busyLabel="Cancelando…"
          onClose={() => setCancelling(false)}
          onConfirm={async () => {
            const res = await cancelRequest();
            if (!res.ok) return res.message;
            setCancelling(false);
            await recheckAccess();
            return null;
          }}
        >
          <p>Você sai da fila e perde o seu lugar nela. Um convite já usado não vale de novo.</p>
        </Confirm>
      )}
    </Card>
  );
}

/** A sessão deste aparelho acabou porque o acesso foi removido. */
export function RemovedScreen({ onContinue }: { onContinue: () => void }) {
  return (
    <Card title={TITLES.removed}>
      <p class="login-lead">
        A cópia dos dados da sua conta neste aparelho foi apagada. O que está guardado na conta continua no servidor.{" "}
        <DeleteAccountContact />
      </p>
      <Button variant="primary" onClick={onContinue}>
        Ir para a tela de entrada
      </Button>
    </Card>
  );
}
