import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { isEmail } from "../auth/email.ts";
import { Banner, Button } from "../components/controls.tsx";

/** Um campo de e-mail e um botão. `onSubmit` devolve a mensagem de erro, ou `null` (e então o campo é limpo). */
export function EmailForm({
  label,
  action,
  busyLabel,
  onSubmit,
  children,
}: {
  label: string;
  action: string;
  busyLabel?: string;
  onSubmit: (email: string) => Promise<string | null>;
  /** O que a pessoa precisa saber antes de enviar, entre o campo e o botão. */
  children?: ComponentChildren;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      class="acc-form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const to = email.trim().toLowerCase();
        if (!isEmail(to)) {
          setError("Digite um e-mail válido, como nome@example.com.");
          return;
        }
        setBusy(true);
        setError(null);
        const message = await onSubmit(to);
        setBusy(false);
        setError(message);
        if (message === null) setEmail("");
      }}
    >
      <label class="login-field">
        <span>{label}</span>
        <input
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellcheck={false}
          placeholder="nome@example.com"
          value={email}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id : undefined}
          onInput={(e) => {
            setEmail(e.currentTarget.value);
            setError(null);
          }}
        />
      </label>
      {error && (
        <div id={id}>
          <Banner kind="error">{error}</Banner>
        </div>
      )}
      {children}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? (busyLabel ?? "Um instante…") : action}
      </Button>
    </form>
  );
}
