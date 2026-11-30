/*
  Ajustes > Convidar (members). Mostra só o que a pessoa já sabe: quantos convites restam e o que ela
  enviou. Nada aqui diz se o e-mail tem conta, está na fila, foi recusado ou não quer convites.
*/
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useSession } from "../auth/session.ts";
import { Banner, Button, Loading } from "../components/controls.tsx";
import { Confirm } from "../components/confirm.tsx";
import { BackIcon } from "../components/icons.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { useOnline } from "../net/useOnline.ts";
import { Link } from "../router/router.tsx";
import { cancelMyInvite, dayText, fetchMyInvites, sendInvite, useAccess } from "./access.ts";
import { EmailForm } from "./EmailForm.tsx";
import type { MyInvites } from "./types.ts";

export const BackToSettings = () => (
  <Link href="/ajustes" class="head-link">
    <BackIcon />
    Ajustes
  </Link>
);

/** "1 convite", "3 convites". */
export const countText = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function InvitePage() {
  const access = useAccess();
  const session = useSession();
  const online = useOnline();
  const [data, setData] = useState<MyInvites | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; email: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const allowed = access?.role === "member";

  const load = useCallback(async () => {
    const res = await fetchMyInvites();
    if (res.ok) setData(res.data);
    setFailure(res.ok ? null : res.message);
  }, []);
  useEffect(() => {
    if (allowed && online) void load();
  }, [allowed, online, load]);

  const header = <PageHeader title="Convidar" action={<BackToSettings />} />;
  if (!online || (!access && session.status === "in" && session.offline)) {
    return (
      <>
        {header}
        <EmptyState title="Convidar precisa de internet">Conecte-se para ver os seus convites e enviar um novo.</EmptyState>
      </>
    );
  }
  if (!allowed) {
    return (
      <>
        {header}
        <EmptyState title="Esta tela é dos members">
          {access?.role === "operator" ? (
            <>
              Operators convidam com vaga reservada, em <Link href="/ajustes/pessoas?aba=convites">Pessoas</Link>.
            </>
          ) : (
            "Ela aparece quando você tem acesso ao Busu."
          )}
        </EmptyState>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {header}
        {failure ? (
          <Banner kind="error" action={{ label: "Tentar de novo", onClick: () => void load() }}>
            {failure}
          </Banner>
        ) : (
          <Loading />
        )}
      </>
    );
  }

  const me = session.status === "in" ? session.email : "";
  return (
    <>
      {header}
      <section class="setting" aria-labelledby="h-novo-convite">
        <h2 id="h-novo-convite">
          {data.left > 0 ? `Você tem ${countText(data.left, "convite", "convites")}` : "Você não tem convites agora"}
        </h2>
        {data.paused && <Banner title="Convites pausados.">Quem usar um convite já enviado vai para a fila.</Banner>}
        {!data.paused && data.left > 0 && (
          <EmailForm
            label="E-mail de quem você convida"
            action="Enviar convite"
            busyLabel="Enviando…"
            onSubmit={async (email) => {
              setDone(null);
              const res = await sendInvite(email);
              await load();
              if (!res.ok) return res.message;
              setDone(`Convite criado para ${email}. Se o e-mail não chegar, avise a pessoa: basta ela entrar no Busu com esse endereço.`);
              return null;
            }}
          >
            <p>
              O e-mail do convite vai mostrar o seu endereço, <span class="account-mail">{me}</span>. A pessoa entra direto enquanto houver vaga;
              sem vaga, ela vai para a fila.
            </p>
          </EmailForm>
        )}
        {failure && <p role="alert">{failure}</p>}
        <p role="status" class="acc-done">
          {done}
        </p>
        <p>
          O convite vale 14 dias. Se ninguém usar, ele volta para você depois desse prazo. Cancelar tira a validade na hora, mas não devolve o
          convite antes.
        </p>
      </section>

      <section class="setting" aria-labelledby="h-enviados">
        <h2 id="h-enviados" ref={heading} tabIndex={-1}>
          Enviados nos últimos 14 dias
        </h2>
        {data.sent.length === 0 ? (
          <p>Nenhum convite.</p>
        ) : (
          <ul class="acc-list">
            {data.sent.map((item) => (
              <li key={item.id} class="acc-row">
                <b>{item.email}</b>
                <p>
                  Enviado em {dayText(item.sentAt)}. {item.cancelled ? `Cancelado; o prazo acaba em ${dayText(item.expiresAt)}.` : `Prazo: ${dayText(item.expiresAt)}.`}
                </p>
                {!item.cancelled && (
                  <div class="acc-actions">
                    <Button onClick={() => setCancelling(item)}>
                      Cancelar<span class="sr-only"> o convite de {item.email}</span>
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {cancelling && (
        <Confirm
          title="Cancelar este convite?"
          action="Cancelar convite"
          busyLabel="Cancelando…"
          onClose={() => setCancelling(null)}
          onConfirm={async () => {
            const res = await cancelMyInvite(cancelling.id);
            if (!res.ok) return res.message;
            setCancelling(null);
            setDone(`O convite de ${cancelling.email} foi cancelado.`);
            await load();
            queueMicrotask(() => heading.current?.focus());
            return null;
          }}
        >
          <p>
            <b class="acc-mail">{cancelling.email}</b> não vai mais poder usar este convite. Se já usou, nada muda para essa pessoa. O convite só
            volta para você, se ninguém usou, quando o prazo acabar.
          </p>
        </Confirm>
      )}
    </>
  );
}
