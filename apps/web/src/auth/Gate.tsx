/*
  A guarda de sessão da casca. Fica em volta do app inteiro (main.tsx):
  - ao abrir, pergunta ao servidor quem está logado e traz os dados da conta antes de mostrar as telas;
  - sem sessão: tela de entrada;
  - sem rede, mas este aparelho já tem a cópia de uma conta: abre com o que tem;
  - sessão que vence no meio do uso (um 401 em qualquer chamada): a tela de entrada cobre o app,
    que continua montado por baixo; ao entrar de novo, o que a pessoa digitava está lá.
*/
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
  accountEpoch,
  clearLocalAccount,
  flushAccount,
  hasPendingChanges,
  readAccountMeta,
  startAccountSync,
  stopAccountSync,
  syncAccount,
} from "../account/sync.ts";
import { useStore } from "../lib/store.ts";
import { navigate } from "../router/router.tsx";
import { LoginScreen } from "./Login.tsx";
import { fetchMe, postLogout, sessionStore, useSession } from "./session.ts";

/** Abre o app para a conta. O envio das mudanças locais é ligado ANTES de as telas aparecerem: nenhum toque fica de fora. */
function enter(email: string, offline: boolean): void {
  startAccountSync(email);
  sessionStore.set({ status: "in", email, offline });
}

/** Pergunta ao servidor pela sessão e acerta o estado. Chamada ao abrir e quando a rede volta. */
export async function checkSession(): Promise<void> {
  const me = await fetchMe();
  if (me.ok) {
    await syncAccount(me.data.email); // se falhar, o app abre com a cópia do aparelho e tenta de novo depois
    enter(me.data.email, false);
    return;
  }
  if (me.status === 401) {
    const was = sessionStore.get();
    sessionStore.set({ status: "out", expired: was.status === "in" });
    return;
  }
  // o servidor não respondeu: quem já entrou neste aparelho segue com o que está guardado
  const meta = readAccountMeta();
  if (meta) enter(meta.email, true);
  else sessionStore.set({ status: "out", expired: false });
}

/** Depois do código aceito: traz (ou sobe) os dados da conta e abre o app. */
export async function completeSignIn(email: string): Promise<void> {
  await syncAccount(email);
  enter(email, false);
}

export type SignOutResult = { ok: true } | { ok: false; message: string };

/** Sair: garante que o que mudou está na conta, encerra a sessão no servidor e limpa a cópia do aparelho. */
export async function signOut(): Promise<SignOutResult> {
  if (hasPendingChanges()) {
    const sent = await flushAccount();
    if (!sent.ok && sent.reason !== "unauthorized") {
      return { ok: false, message: "Há mudanças que ainda não foram guardadas na conta. Confira a internet e tente sair de novo." };
    }
  }
  const res = await postLogout();
  if (!res.ok && res.status !== 401) {
    return { ok: false, message: res.reason === "network" ? "Sem conexão com o servidor: não deu para sair agora." : res.message };
  }
  stopAccountSync();
  clearLocalAccount();
  sessionStore.set({ status: "out", expired: false });
  navigate("/", { replace: true });
  return { ok: true };
}

export function AuthGate({ children }: { children: ComponentChildren }) {
  const session = useSession();
  const epoch = useStore(accountEpoch);
  const lastEmail = useRef<string | null>(null);
  const signedIn = session.status === "in";
  const email = signedIn ? session.email : null;
  const offline = signedIn && session.offline;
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

  const expired = session.status === "out" && session.expired;
  return (
    <>
      {(signedIn || expired) && (
        // a chave troca quando muda a conta ou quando os trajetos vieram de outro aparelho: as telas nascem de novo
        <div class="gate-app" key={`${lastEmail.current}:${epoch}`} hidden={!signedIn} inert={!signedIn}>
          {children}
        </div>
      )}
      {session.status === "out" && <LoginScreen expired={session.expired} onSignedIn={completeSignIn} />}
    </>
  );
}
