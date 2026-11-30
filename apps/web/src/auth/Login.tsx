/*
  Tela de entrada: e-mail, depois o código de 6 números que chega por e-mail. Sem senha.
  O código só vale no navegador que o pediu (um cookie que o JavaScript não lê). Um pedido recusado
  (429, 503) não mexe no código anterior: quem já tem um entra por "Já tenho um código".
*/
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button } from "../components/controls.tsx";
import { isEmail } from "./email.ts";
import { PrivacyNotice } from "./Privacy.tsx";
import { requestLoginCode, type SessionResponse, verifyLoginCode } from "./session.ts";

/** O mesmo intervalo que o servidor exige entre dois pedidos para o mesmo e-mail. */
export const RESEND_WAIT_S = 60;
export const CODE_LENGTH = 6;

/** "em 45 s", "em 12 min", "em 3 h": quanto falta para poder pedir outro código. */
export function waitText(seconds: number): string {
  if (seconds < 120) return `em ${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 120 ? `em ${minutes} min` : `em ${Math.ceil(minutes / 60)} h`;
}

/** Numa recusa, um código que já chegou (ou que ainda chegue) continua valendo neste navegador. */
const haveCode = (onCodeStep: boolean) =>
  onCodeStep ? "Se um código chegou, digite-o aqui." : "Se um código chegou, toque em “Já tenho um código”.";

const onlyDigits = (text: string) => text.replace(/\D/g, "").slice(0, CODE_LENGTH);

export function LoginScreen({ expired = false, onSignedIn }: { expired?: boolean; onSignedIn: (session: SessionResponse) => void | Promise<void> }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** De que e-mail é o código do passo 2. */
  const [codeEmail, setCodeEmail] = useState("");
  /** O último pedido ACEITO: só ele quer dizer que um código foi pedido. */
  const [sent, setSent] = useState<{ to: string; at: number } | null>(null);
  /** Até quando esperar para pedir outro, depois de um pedido aceito ou recusado (relógio do aparelho, ms). */
  const [wait, setWait] = useState<{ to: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  const waitS = wait && wait.to === codeEmail ? Math.max(0, Math.ceil((wait.until - now) / 1000)) : 0;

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
      setSent({ to, at: t });
      setWait({ to, until: t + RESEND_WAIT_S * 1000 });
      setCodeEmail(to);
      setCode("");
      setStep("code");
      if (again) setNotice("Pedimos um código novo. O anterior não vale mais.");
      return;
    }
    if (res.reason === "limited" && res.retryAfterS !== undefined) {
      setWait({ to, until: t + res.retryAfterS * 1000 });
      setError(`Muitos pedidos de código. Tente de novo ${waitText(res.retryAfterS)}. ${haveCode(again)}`);
      return;
    }
    setError(res.reason === "unavailable" ? `${res.message} ${haveCode(again)}` : res.message);
  }

  /** O e-mail digitado, ou `null` (e o aviso na tela) se não parece um e-mail. */
  function typedEmail(): string | null {
    const to = email.trim().toLowerCase();
    if (isEmail(to)) return to;
    setError("Digite um e-mail válido, como nome@example.com.");
    return null;
  }

  function submitEmail(e: Event) {
    e.preventDefault();
    if (busy) return;
    const to = typedEmail();
    if (to === null) return;
    // voltou para corrigir e manteve o e-mail: o código que acabou de ser pedido continua valendo
    if (sent && sent.to === to && Date.now() - sent.at < RESEND_WAIT_S * 1000) {
      openCodeStep(to);
      return;
    }
    void sendCode(to, false);
  }

  /** Vai para o passo do código sem pedir outro: o que já chegou continua valendo. */
  function openCodeStep(to: string) {
    setError(null);
    setNotice(null);
    setCode("");
    setNow(Date.now());
    setCodeEmail(to);
    setStep("code");
  }

  const verifying = useRef(false);
  async function submitCode(value: string) {
    if (busy || verifying.current) return;
    if (value.length !== CODE_LENGTH) {
      setError(`Digite os ${CODE_LENGTH} números do código.`);
      return;
    }
    verifying.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await verifyLoginCode(codeEmail, value);
    verifying.current = false;
    if (res.ok) {
      await onSignedIn(res.data);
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
            <Button
              disabled={busy}
              onClick={() => {
                const to = typedEmail();
                if (to !== null) openCodeStep(to);
              }}
            >
              Já tenho um código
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
              Use o código de 6 números enviado para <b>{codeEmail}</b>. Ele vale por 10 minutos, só neste navegador.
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
              <Button disabled={busy || waitS > 0} onClick={() => void sendCode(codeEmail, true)} {...(waitS > 0 ? { hint: waitText(waitS) } : {})}>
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
        <PrivacyNotice />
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
