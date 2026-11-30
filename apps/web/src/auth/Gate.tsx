/*
  A guarda de sessão e de acesso da casca. Fica em volta do app inteiro (main.tsx):
  - ao abrir, pergunta ao servidor quem está logado e traz os dados da conta antes de mostrar as telas;
  - sem sessão: tela de entrada;
  - com sessão, mas sem acesso (na fila, recusado, removido): só a tela da situação. Nada da conta é pedido
    nem enviado. Quando o acesso chega, segue a entrada normal, que leva os dados do aparelho para a conta;
  - acesso removido com o app aberto: as telas fecham e a cópia deste aparelho é apagada;
  - sem rede, mas este aparelho já tem a cópia de uma conta: abre com o que tem;
  - sessão que vence no meio do uso (um 401 em qualquer chamada): a tela de entrada cobre o app,
    que continua montado por baixo; ao entrar de novo, o que a pessoa digitava está lá.
*/
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RemovedScreen, RestrictedScreen } from "../access/Restricted.tsx";
import {
  accountEpoch,
  clearLocalAccount,
  flushAccount,
  hasPendingChanges,
  readAccountMeta,
  startAccountSync,
  stopAccountSync,
  type SyncOutcome,
  syncAccount,
} from "../account/sync.ts";
import { useStore } from "../lib/store.ts";
import { navigate } from "../router/router.tsx";
import { LoginScreen } from "./Login.tsx";
import { accessDoubt, accessStore, fetchMe, postLogout, type SessionResponse, sessionStore, useSession } from "./session.ts";

/** De quanto em quanto tempo conferir a situação, com a tela visível: esperando acesso, e já com acesso. */
export const WAITING_CHECK_MS = 60_000;
export const ACTIVE_CHECK_MS = 5 * 60_000;

/** Abre o app para a conta. O envio das mudanças locais é ligado ANTES de as telas aparecerem: nenhum toque fica de fora. */
function enter(email: string, offline: boolean): void {
  startAccountSync(email);
  sessionStore.set({ status: "in", email, offline });
}

/** Sem acesso: fecha o app. Quem foi removido também perde a cópia deste aparelho (só se for dele). */
function restrict({ email, access }: SessionResponse): void {
  stopAccountSync();
  accessStore.set(null);
  if (access.status === "removed" && readAccountMeta()?.email === email) clearLocalAccount();
  sessionStore.set({ status: "restricted", email, access });
}

/** A sessão acabou porque o acesso foi removido. */
function dropRemoved(): void {
  stopAccountSync();
  accessStore.set(null);
  if (readAccountMeta()) clearLocalAccount();
  sessionStore.set({ status: "removed" });
}

/** Com a resposta do servidor: traz (ou sobe) os dados da conta e abre o app, ou mostra a situação. */
export async function completeSignIn(session: SessionResponse): Promise<void> {
  if (session.access.status !== "active") {
    restrict(session);
    return;
  }
  const before = sessionStore.get();
  const synced = await syncAccount(session.email); // se falhar, o app abre com a cópia do aparelho e tenta de novo depois
  if (sessionStore.get() !== before) return; // a pessoa saiu enquanto isso
  if (!synced.ok && synced.status === 403) {
    const again = await fetchMe(); // o acesso caiu no meio?
    if (sessionStore.get() !== before) return;
    if (again.ok && again.data.access.status !== "active") return restrict(again.data);
  }
  accessStore.set(session.access);
  enter(session.email, false);
}

/** Pergunta ao servidor pela sessão e acerta o estado. Chamada ao abrir e quando a rede volta. */
export async function checkSession(): Promise<void> {
  const before = sessionStore.get();
  const me = await fetchMe();
  if (sessionStore.get() !== before) return; // entrou ou saiu enquanto o pedido ia e voltava
  if (me.ok) return completeSignIn(me.data);
  if (me.status === 401) {
    if (me.code === "access_removed") dropRemoved();
    else sessionStore.set({ status: "out", expired: before.status === "in" });
    return;
  }
  // o servidor não respondeu: quem já entrou neste aparelho segue com o que está guardado
  const meta = readAccountMeta();
  if (meta) enter(meta.email, true);
  else sessionStore.set({ status: "out", expired: false });
}

/**
 * Confere só a situação, com a tela aberta: papel novo, acesso dado ou retirado. Sem resposta do servidor,
 * nada muda. Não sincroniza os dados de quem continua com acesso.
 */
export async function recheckAccess(): Promise<void> {
  const before = sessionStore.get();
  const me = await fetchMe();
  if (sessionStore.get() !== before) return;
  if (!me.ok) {
    if (me.status !== 401) return;
    if (me.code === "access_removed") dropRemoved();
    else if (before.status === "in") sessionStore.set({ status: "out", expired: true });
    else if (before.status === "restricted") sessionStore.set({ status: "out", expired: false });
    return;
  }
  if (me.data.access.status === "active" && before.status === "in" && before.email === me.data.email) {
    if (JSON.stringify(accessStore.get()) !== JSON.stringify(me.data.access)) accessStore.set(me.data.access);
    return;
  }
  if (before.status === "out") return; // quem abre a sessão de novo é a tela de entrada
  await completeSignIn(me.data);
}

export type SignOutResult =
  | { ok: true }
  /** `unsaved`: o servidor não guarda as mudanças pendentes; dá para sair mesmo assim, perdendo-as. */
  | { ok: false; message: string; unsaved?: true };

function unsavedMessage(outcome: Extract<SyncOutcome, { ok: false }>): SignOutResult {
  if (outcome.reason === "network") {
    return { ok: false, message: "Há mudanças que ainda não foram guardadas na conta. Confira a internet e tente sair de novo." };
  }
  const cause =
    outcome.status === 413
      ? "Seus trajetos e lugares passaram do tamanho que uma conta pode guardar."
      : outcome.status === 507
        ? "O servidor está sem espaço para guardar mais dados."
        : "O servidor não conseguiu guardar os dados agora.";
  return { ok: false, unsaved: true, message: `${cause} O problema não é a sua internet.` };
}

/**
 * Sair: garante que o que mudou está na conta, encerra a sessão no servidor e limpa a cópia do aparelho.
 * - `everywhere`: encerra também as sessões dos outros aparelhos;
 * - `discard`: sai mesmo com mudanças que o servidor não guardou.
 */
export async function signOut({ everywhere = false, discard = false } = {}): Promise<SignOutResult> {
  const session = sessionStore.get();
  if (session.status === "in" && !discard && hasPendingChanges()) {
    const sent = await flushAccount();
    if (!sent.ok && sent.reason !== "unauthorized") return unsavedMessage(sent);
  }
  const meta = readAccountMeta();
  const email = session.status === "in" || session.status === "restricted" ? session.email : null;
  // sem acesso, nada sobe: uma mudança antiga deste aparelho só se perde com a pessoa sabendo
  if (session.status === "restricted" && !discard && meta?.email === email && meta?.dirty) {
    return { ok: false, unsaved: true, message: "Há mudanças neste aparelho que só iriam para a conta depois da aprovação." };
  }
  const res = await postLogout(everywhere);
  if (!res.ok && res.status !== 401) {
    return { ok: false, message: res.reason === "network" ? "Sem conexão com o servidor: não deu para sair agora." : res.message };
  }
  leave(email, session.status === "in");
  return { ok: true };
}

/** A sessão já acabou no servidor: limpa a cópia do aparelho e mostra a entrada. */
export function leave(email: string | null, wasIn = false): void {
  stopAccountSync();
  accessStore.set(null);
  // quem só esperava acesso pode ter dados que nunca foram de conta nenhuma: esses ficam
  if (wasIn || readAccountMeta()?.email === email) clearLocalAccount();
  sessionStore.set({ status: "out", expired: false });
  navigate("/", { replace: true });
}

export function AuthGate({ children }: { children: ComponentChildren }) {
  const session = useSession();
  const epoch = useStore(accountEpoch);
  const doubt = useStore(accessDoubt);
  const lastEmail = useRef<string | null>(null);
  const signedIn = session.status === "in";
  const email = signedIn ? session.email : null;
  const offline = signedIn && session.offline;
  const expired = session.status === "out" && session.expired;
  const waiting = session.status === "restricted";
  if (email) lastEmail.current = email;

  useEffect(() => {
    if (sessionStore.get().status === "loading") void checkSession();
  }, []);

  // abriu sem rede: quando ela voltar, confere a sessão e busca a conta
  useEffect(() => {
    if (!offline) return;
    const retry = () => void checkSession();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [offline]);

  // com a tela aberta: ao voltar para o app, quando a rede volta e de tempos em tempos
  useEffect(() => {
    if ((!signedIn && !waiting) || offline) return;
    const every = waiting ? WAITING_CHECK_MS : ACTIVE_CHECK_MS;
    let last = Date.now();
    const check = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      last = Date.now();
      void recheckAccess();
    };
    const onVisible = () => {
      if (waiting || Date.now() - last >= WAITING_CHECK_MS) check();
    };
    const id = setInterval(check, every);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [signedIn, waiting, offline]);

  // um 403 numa tela, ou um 401 no meio do uso (que pode ser o acesso removido)
  useEffect(() => {
    if (doubt > 0 || expired) void recheckAccess();
  }, [doubt, expired]);

  if (session.status === "loading") {
    return (
      <div class="login login-wait" role="status" aria-label="Abrindo o Busu">
        <div class="login-logo">
          <img class="brand-light" src="/logo-v-light.svg" alt="" />
          <img class="brand-dark" src="/logo-v-dark.svg" alt="" />
        </div>
      </div>
    );
  }

  return (
    <>
      {(signedIn || expired) && (
        // a chave troca quando muda a conta ou quando os trajetos vieram de outro aparelho: as telas nascem de novo
        <div class="gate-app" key={`${lastEmail.current}:${epoch}`} hidden={!signedIn} inert={!signedIn}>
          {children}
        </div>
      )}
      {session.status === "out" && <LoginScreen expired={session.expired} onSignedIn={completeSignIn} />}
      {session.status === "restricted" && <RestrictedScreen email={session.email} access={session.access} />}
      {session.status === "removed" && <RemovedScreen onContinue={() => leave(null)} />}
    </>
  );
}
