import type { AnchorHTMLAttributes, ComponentChildren } from "preact";
import { createStore, useStore } from "../lib/store.ts";

/*
  Roteador mínimo próprio, sobre a History API (cerca de 60 linhas).
  Escolhido no lugar do preact-iso: o app tem poucas rotas planas, sem parâmetros,
  e o estado já mora na URL; uma dependência a menos e nada de carregar o que não se usa.
*/

export type RoutePath = "/" | "/novo" | "/explorar" | "/ajustes" | "/ajustes/convidar" | "/ajustes/pessoas" | "/vitrine";

/** Tira barra final e query/hash; "" vira "/". */
export function normalizePath(raw: string): string {
  const path = (raw.split(/[?#]/)[0] ?? "").replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

function currentPath(): string {
  return normalizePath(window.location.pathname);
}

export const pathStore = createStore<string>(currentPath());

/** A query da URL ("?t=abc" ou ""): estado visível que sobrevive a recarregar. */
export const searchStore = createStore<string>(window.location.search);

/** Lê a URL de novo (estado inicial e voltar/avançar do navegador). */
export function syncPathFromLocation(): void {
  searchStore.set(window.location.search);
  pathStore.set(currentPath());
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", syncPathFromLocation);
}

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  const path = normalizePath(to);
  const q = to.indexOf("?");
  const rawSearch = q < 0 ? "" : (to.slice(q).split("#")[0] ?? "");
  const search = rawSearch === "?" ? "" : rawSearch;
  if (path !== currentPath() || search !== window.location.search) {
    if (opts.replace) window.history.replaceState(null, "", path + search);
    else window.history.pushState(null, "", path + search);
  }
  searchStore.set(search);
  pathStore.set(path);
}

export function usePath(): string {
  return useStore(pathStore);
}

/** Lê um parâmetro da query (null se não houver). */
export function useQueryParam(name: string): string | null {
  const search = useStore(searchStore);
  return new URLSearchParams(search).get(name);
}

/**
 * Troca um parâmetro da query sem sair da tela. null remove.
 * Por padrão não empilha histórico; com `push`, empilha (o voltar do aparelho desfaz).
 */
export function setQueryParam(name: string, value: string | null, opts: { push?: boolean } = {}): void {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const s = params.toString();
  navigate(currentPath() + (s ? "?" + s : ""), { replace: !opts.push });
}

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "role"> {
  href: string;
  children?: ComponentChildren;
}

/** Âncora de verdade (abre em nova aba, copia o endereço); o clique simples navega sem recarregar. */
export function Link({ href, onClick, children, ...rest }: LinkProps) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}
