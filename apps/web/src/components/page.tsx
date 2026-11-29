import type { ComponentChildren } from "preact";

/** Cabeçalho de página: título (recebe o foco ao trocar de tela) e uma ação opcional à direita. */
export function PageHeader({ title, action }: { title: string; action?: ComponentChildren }) {
  return (
    <header class="page-head">
      <h1 tabIndex={-1}>{title}</h1>
      {action}
    </header>
  );
}

/** Estado vazio honesto. */
export function EmptyState({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  );
}

export function UnderConstruction() {
  return <EmptyState title="Em construção">Esta tela chega no próximo passo.</EmptyState>;
}
