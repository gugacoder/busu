/*
  Aviso de que um dado de conta mudou neste aparelho (trajetos, lugares guardados, tema).
  Quem guarda no localStorage chama `touchLocal()`; quem sincroniza com o servidor (src/account/sync.ts)
  escuta. Sem ninguém escutando (sem sessão, ou nos testes), não acontece nada.
*/
type Listener = () => void;

const listeners = new Set<Listener>();

export function touchLocal(): void {
  for (const l of [...listeners]) l();
}

export function onLocalChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
