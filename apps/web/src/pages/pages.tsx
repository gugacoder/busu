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
        <p>A escolha fica guardada neste aparelho. No automático, o app acompanha o claro e o escuro do celular.</p>
      </section>
      <section class="setting" aria-labelledby="h-versao">
        <h2 id="h-versao">Versão do app</h2>
        <p>
          <span class="ver">{__APP_VERSION__}</span>
        </p>
      </section>
    </>
  );
}
