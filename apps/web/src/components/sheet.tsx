/*
  Gaveta de baixo (celular). Nos tamanhos maiores ela vira painel lateral: passo futuro.
  - é um diálogo modal: o foco entra nela, fica preso e volta para quem abriu ao fechar;
  - fecha por Esc e pelo toque fora; quem decide se está aberta é quem a usa.
*/
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/** Prende o foco no elemento enquanto ele existir; Esc chama onClose; ao sair, devolve o foco. */
export function useSheetFocus(panel: RefObject<HTMLElement | null>, onClose: () => void, enabled = true): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!enabled) return;
    const el = panel.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el.querySelector<HTMLElement>("[data-close]"))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(el.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])"));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // depois que a gaveta sai da página, o foco volta para quem a abriu
      queueMicrotask(() => {
        if (before && document.contains(before)) before.focus();
      });
    };
  }, [enabled, panel]);
}

export function Sheet({
  labelledBy,
  onClose,
  embedded = false,
  class: cls,
  children,
}: {
  /** id do título da gaveta. */
  labelledBy: string;
  onClose: () => void;
  /** Na vitrine: fica no fluxo e não toma o foco. */
  embedded?: boolean;
  class?: string;
  children: ComponentChildren;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useSheetFocus(panel, onClose, !embedded);
  return (
    <>
      {!embedded && <div class="drw-back" onClick={onClose} />}
      <div
        class={["drw", embedded ? "embedded" : "", cls ?? ""].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal={embedded ? undefined : "true"}
        aria-labelledby={labelledBy}
        ref={panel}
      >
        <div class="drw-grab" aria-hidden="true" />
        {children}
      </div>
    </>
  );
}
