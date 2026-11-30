import { useEffect, useState } from "preact/hooks";
import { fetchSummary, useAccess } from "../access/access.ts";
import { OperatorInvite } from "../access/OperatorInvite.tsx";
import { DeleteAccountContact } from "../auth/Privacy.tsx";
import { useSession } from "../auth/session.ts";
import { SignOutButtons } from "../auth/SignOut.tsx";
import { useOnline } from "../net/useOnline.ts";
import { BackIcon } from "../components/icons.tsx";
import { Segmented } from "../components/controls.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { Link } from "../router/router.tsx";
import { type ThemeChoice, useTheme } from "../theme/theme.ts";

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Tela não encontrada" />
      <EmptyState title="Não achei essa tela">
        O endereço pode ter mudado. <Link href="/">Voltar para Meus trajetos</Link>
      </EmptyState>
    </>
  );
}

const THEME_OPTIONS = [
  { value: "light", label: "Claro" },
  { value: "auto", label: "Automático", hint: "segue o celular" },
  { value: "dark", label: "Escuro" },
] as const satisfies readonly { value: ThemeChoice; label: string; hint?: string }[];

export function SettingsPage() {
  const [theme, setTheme] = useTheme();
  const session = useSession();
  const account = session.status === "in" ? session : null;
  return (
    <>
      <PageHeader
        title="Ajustes"
        action={
          <Link href="/" class="head-link">
            <BackIcon />
            Meus trajetos
          </Link>
        }
      />
      <section class="setting" aria-labelledby="h-tema">
        <h2 id="h-tema">Tema</h2>
        <Segmented label="Tema" options={THEME_OPTIONS} value={theme} onChange={setTheme} />
        <p>
          {account ? "A escolha fica guardada na sua conta." : "A escolha fica guardada neste aparelho."} No automático, o app acompanha o
          claro e o escuro do celular.
        </p>
      </section>
      <AccessSection />
      <section class="setting" aria-labelledby="h-versao">
        <h2 id="h-versao">Versão do app</h2>
        <p>
          <span class="ver">{__APP_VERSION__}</span>
        </p>
      </section>
      {account && <AccountSection email={account.email} offline={account.offline} />}
    </>
  );
}

/** "Convidar" para members; "Pessoas", com quantos pedidos esperam, para operators; e o convite para ser operator. */
function AccessSection() {
  const access = useAccess();
  const online = useOnline();
  const operator = access?.role === "operator";
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    if (!operator || !online) {
      setWaiting(null);
      return;
    }
    let gone = false;
    void fetchSummary().then((res) => {
      if (!gone) setWaiting(res.ok ? res.data.counts.queue : null);
    });
    return () => {
      gone = true;
    };
  }, [operator, online]);

  return (
    <>
      {access?.operatorInvite && (
        <section class="setting" aria-labelledby="h-operator">
          <h2 id="h-operator">Convite para ser operator</h2>
          <OperatorInvite expiresAt={access.operatorInvite.expiresAt} />
        </section>
      )}
      {access?.role === "member" && (
        <Link href="/ajustes/convidar" class="setting-link">
          <span>
            Convidar
            <small>Chame alguém para o Busu</small>
          </span>
          <BackIcon />
        </Link>
      )}
      {operator && (
        <Link href="/ajustes/pessoas" class="setting-link">
          <span>
            Pessoas
            <small>Pedidos, vagas e convites</small>
          </span>
          {waiting !== null && waiting > 0 && (
            <span class="count-badge">
              {waiting} <span class="sr-only">{waiting === 1 ? "pedido na fila" : "pedidos na fila"}</span>
            </span>
          )}
          <BackIcon />
        </Link>
      )}
    </>
  );
}

/** A conta e o "Sair", discretos, no fim dos Ajustes. Só existe com sessão. */
function AccountSection({ email, offline }: { email: string; offline: boolean }) {
  return (
    <section class="setting" aria-labelledby="h-conta">
      <h2 id="h-conta">Conta</h2>
      <p>
        Você entrou como <span class="account-mail">{email}</span>. Seus trajetos, lugares guardados e tema ficam nessa conta.
        {offline && " Sem conexão com o servidor agora: o que você mudar sobe quando a rede voltar."}
      </p>
      <SignOutButtons />
      <p>
        <DeleteAccountContact />
      </p>
    </section>
  );
}
