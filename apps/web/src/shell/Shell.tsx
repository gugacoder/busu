import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useAccess } from "../access/access.ts";
import { Banner } from "../components/controls.tsx";
import { useOnline } from "../net/useOnline.ts";
import { Link, navigate, usePath } from "../router/router.tsx";
import { applyUpdate, useUpdateAvailable } from "../pwa/update.ts";

interface NavItem {
  href: string;
  label: string;
  icon: string;
  cls?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Meus trajetos", icon: "it" },
  { href: "/novo", label: "Novo trajeto", icon: "ia", cls: "add" },
  { href: "/explorar", label: "Explorar", icon: "ie" },
];

/** Barra de baixo, no polegar: três itens, ícone sempre com rótulo, alvo de 44 px ou mais. */
export function BottomNav() {
  const path = usePath();
  return (
    <nav class="nav2" aria-label="Principal">
      <div class="nav2-in">
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            class={item.cls ?? ""}
            aria-current={path === item.href ? "page" : undefined}
          >
            <i class={`ic ${item.icon}`} aria-hidden="true" />
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/**
 * A marca no topo: o logo horizontal gerado de brand/busu (npm run brand), um arquivo por tema.
 * Quem escolhe qual aparece é o CSS (shell.css), pelo mesmo critério dos tokens de cor. A altura é
 * fixa e a largura segue a proporção do próprio arquivo.
 */
export function BrandMark() {
  return (
    <div class="brand">
      <img class="brand-light" src="/logo-h-light.svg" alt="Busu" />
      <img class="brand-dark" src="/logo-h-dark.svg" alt="Busu" />
    </div>
  );
}

/** Avisos de topo: sem rede e versão nova. */
export function StatusBanners() {
  const online = useOnline();
  const updateAvailable = useUpdateAvailable();
  if (online && !updateAvailable) return null;
  return (
    <>
      {!online && (
        <Banner kind="warn" title="Sem rede.">
          Mostrando só o que já estava guardado.
        </Banner>
      )}
      {updateAvailable && (
        <Banner kind="info" title="Versão nova." action={{ label: "Atualizar agora", onClick: applyUpdate }}>
          Ela só entra quando você tocar.
        </Banner>
      )}
    </>
  );
}

/** As telas com lista e painel lado a lado; nas outras, a largura continua a de leitura. */
const WIDE_PATHS: ReadonlySet<string> = new Set(["/ajustes/pessoas"]);

/** Quem foi convidado para ser operator fica sabendo em qualquer tela; aceitar é nos Ajustes. */
function OperatorInviteBanner() {
  const access = useAccess();
  const path = usePath();
  if (!access?.operatorInvite || path === "/ajustes") return null;
  return (
    <Banner kind="info" title="Convite para ser operator." action={{ label: "Ver convite", onClick: () => navigate("/ajustes") }}>
      Nada muda até você aceitar.
    </Banner>
  );
}

/** A casca: conteúdo rolável, com largura máxima da casca, e a barra de baixo fixa. */
export function Shell({ children }: { children: ComponentChildren }) {
  const path = usePath();
  const content = useRef<HTMLElement>(null);
  const first = useRef(true);

  // Ao trocar de tela: volta ao topo e leva o foco ao título (leitor de tela e teclado).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = content.current;
    if (!el) return;
    el.scrollTop = 0;
    el.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [path]);

  return (
    <div class="app">
      <main class="app-content" ref={content}>
        <div class={WIDE_PATHS.has(path) ? "app-page wide" : "app-page"}>
          <BrandMark />
          <StatusBanners />
          <OperatorInviteBanner />
          {children}
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
