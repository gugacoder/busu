/*
  Tela de entrada: e-mail, depois o código de 6 números que chega por e-mail. Sem senha.
  O servidor responde igual para qualquer e-mail (não diz quem pode entrar); por isso o texto
  fala "se este e-mail puder entrar".
*/
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button } from "../components/controls.tsx";
import { requestLoginCode, verifyLoginCode } from "./session.ts";

/** O mesmo intervalo que o servidor exige entre dois pedidos para o mesmo e-mail. */
export const RESEND_WAIT_S = 60;
export const CODE_LENGTH = 6;

const onlyDigits = (text: string) => text.replace(/\D/g, "").slice(0, CODE_LENGTH);

export function LoginScreen({ expired = false, onSignedIn }: { expired?: boolean; onSignedIn: (email: string) => void | Promise<void> }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Para quem foi o último código, e a partir de quando dá para pedir outro (relógio do aparelho, ms). */
  const [sent, setSent] = useState<{ to: string; resendAt: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  const waitS = sent ? Math.max(0, Math.ceil((sent.resendAt - now) / 1000)) : 0;

  // o relógio da espera do "reenviar" só anda enquanto há espera
  useEffect(() => {
    if (step !== "code" || waitS <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step, waitS > 0]);

  useEffect(() => {
    (step === "email" ? emailInput : codeInput).current?.focus();
  }, [step]);

  async function sendCode(to: string, again: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await requestLoginCode(to);
    setBusy(false);
    const t = Date.now();
    setNow(t);
    if (res.ok) {
      setSent({ to, resendAt: t + RESEND_WAIT_S * 1000 });
      setCode("");
      setStep("code");
      if (again) setNotice("Enviamos um código novo. O anterior não vale mais.");
      return;
    }
    if (res.reason === "limited" && res.retryAfterS !== undefined) setSent({ to, resendAt: t + res.retryAfterS * 1000 });
    setError(res.message);
  }

  function submitEmail(e: Event) {
    e.preventDefault();
    if (busy) return;
    const to = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setError("Digite um e-mail válido, como nome@example.com.");
      return;
    }
    // voltou para corrigir e manteve o e-mail: o código que já foi enviado continua valendo
    if (sent && sent.to === to && Date.now() < sent.resendAt) {
      setError(null);
      setStep("code");
      return;
    }
    void sendCode(to, false);
  }

  const verifying = useRef(false);
  async function submitCode(value: string) {
    if (busy || verifying.current || !sent) return;
    if (value.length !== CODE_LENGTH) {
      setError(`Digite os ${CODE_LENGTH} números do código.`);
      return;
    }
    verifying.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await verifyLoginCode(sent.to, value);
    verifying.current = false;
    if (res.ok) {
      await onSignedIn(res.data.email);
      return; // a casca troca de tela
    }
    setBusy(false);
    setCode("");
    setError(res.message);
    codeInput.current?.focus();
  }

  return (
    <main class="login">
      <div class="login-card">
        <div class="login-logo">
          <img class="brand-light" src="/logo-v-light.svg" alt="Busu" />
          <img class="brand-dark" src="/logo-v-dark.svg" alt="Busu" />
        </div>

        {expired && step === "email" && !error && (
          <Banner kind="info" title="Sua sessão terminou.">
            Entre de novo para continuar de onde parou.
          </Banner>
        )}

        {step === "email" ? (
          <form class="login-form" onSubmit={submitEmail} noValidate>
            <h1>Entrar</h1>
            <p class="login-lead">Digite seu e-mail. Enviamos um código de 6 números para você entrar, sem senha.</p>
            <label class="login-field">
              <span>E-mail</span>
              <input
                ref={emailInput}
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="off"
                autoCorrect="off"
                spellcheck={false}
                placeholder="nome@example.com"
                value={email}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "login-erro" : undefined}
                onInput={(e) => {
                  setEmail(e.currentTarget.value);
                  setError(null); // voltou a digitar: o aviso anterior já cumpriu o papel
                }}
              />
            </label>
            {error && <LoginError text={error} />}
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Enviando…" : "Enviar código"}
            </Button>
          </form>
        ) : (
          <form
            class="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submitCode(code);
            }}
            noValidate
          >
            <h1>Digite o código</h1>
            <p class="login-lead">
              Se <b>{sent?.to}</b> puder entrar, o código de 6 números chega nesse e-mail em instantes. Ele vale por 10 minutos.
            </p>
            <label class="login-field">
              <span>Código</span>
              <input
                ref={codeInput}
                class="login-code"
                type="text"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={CODE_LENGTH}
                placeholder="000000"
                value={code}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "login-erro" : undefined}
                onInput={(e) => {
                  const value = onlyDigits(e.currentTarget.value);
                  e.currentTarget.value = value;
                  setCode(value);
                  if (value !== "") setError(null);
                  // colou ou o teclado preencheu os 6 de uma vez: entra sem mais um toque
                  if (value.length === CODE_LENGTH && code.length < CODE_LENGTH) void submitCode(value);
                }}
              />
            </label>
            {error && <LoginError text={error} />}
            {notice && !error && (
              <p class="login-note" role="status">
                {notice}
              </p>
            )}
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Conferindo…" : "Entrar"}
            </Button>
            <div class="login-more">
              <Button disabled={busy || waitS > 0} onClick={() => sent && void sendCode(sent.to, true)} {...(waitS > 0 ? { hint: `em ${waitS} s` } : {})}>
                Reenviar código
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setCode("");
                  setStep("email");
                }}
              >
                Trocar e-mail
              </Button>
            </div>
            <p class="login-note">Não chegou? Confira a caixa de spam antes de pedir outro.</p>
          </form>
        )}
      </div>
    </main>
  );
}

function LoginError({ text }: { text: string }) {
  return (
    <p class="login-error" id="login-erro" role="alert">
      {text}
    </p>
  );
}
