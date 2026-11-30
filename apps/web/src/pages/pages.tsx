import { useState } from "preact/hooks";
import { signOut } from "../auth/Gate.tsx";
import { DeleteAccountContact } from "../auth/Privacy.tsx";
import { useSession } from "../auth/session.ts";
import { BackIcon } from "../components/icons.tsx";
import { Button, Segmented } from "../components/controls.tsx";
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

/** A conta e o "Sair", discretos, no fim dos Ajustes. Só existe com sessão. */
function AccountSection({ email, offline }: { email: string; offline: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section class="setting" aria-labelledby="h-conta">
      <h2 id="h-conta">Conta</h2>
      <p>
        Você entrou como <span class="account-mail">{email}</span>. Seus trajetos, lugares guardados e tema ficam nessa conta.
        {offline && " Sem conexão com o servidor agora: o que você mudar sobe quando a rede voltar."}
      </p>
      {error && <p role="alert">{error}</p>}
      <Button
        inline
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await signOut();
          // deu certo: a tela de entrada já tomou o lugar desta
          if (!res.ok) {
            setError(res.message);
            setBusy(false);
          }
        }}
      >
        {busy ? "Saindo…" : "Sair"}
      </Button>
      <p>
        <DeleteAccountContact />
      </p>
    </section>
  );
}
