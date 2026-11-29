import type { ButtonHTMLAttributes, ComponentChildren } from "preact";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Linha pequena sob o rótulo ("você está a 650 m dele"). */
  hint?: string;
}

/** Seletor de dois lados (ou mais): o de destaque do Sóbrio. Um grupo de rádio, acessível por teclado. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Nome do grupo para leitor de tela. */
  label: string;
}) {
  return (
    <div class="seg" role="radiogroup" aria-label={label} style={{ "--n": options.length }}>
      {options.map((o) => (
        <button
          type="button"
          role="radio"
          key={o.value}
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.hint && <small>{o.hint}</small>}
        </button>
      ))}
    </div>
  );
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "size"> & {
  /** "primary": ação principal (cheio). "secondary": o botão do Sóbrio (borda). */
  variant?: "primary" | "secondary";
  /** Texto miúdo ao lado ("dado das 13:58:20"). */
  hint?: string;
  /** Largura pelo conteúdo, em vez de preencher a linha. */
  inline?: boolean;
  children?: ComponentChildren;
};

export function Button({ variant = "secondary", hint, inline, children, class: cls, ...rest }: ButtonProps) {
  const className = ["btn", variant === "primary" ? "primary" : "", inline ? "inline" : "", cls ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" {...rest} class={className}>
      {children}
      {hint && <small>{hint}</small>}
    </button>
  );
}

export type BannerKind = "warn" | "error" | "info";

/** Faixa de aviso reutilizável: sem rede (warn), erro (error), versão nova (info). */
export function Banner({
  kind = "warn",
  title,
  children,
  action,
}: {
  kind?: BannerKind;
  title?: string;
  children?: ComponentChildren;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div class={`ban ${kind === "warn" ? "" : kind}`.trim()} role={kind === "error" ? "alert" : "status"}>
      <span class="ban-t">
        {title && <b>{title} </b>}
        {children}
      </span>
      {action && <Button onClick={action.onClick}>{action.label}</Button>}
    </div>
  );
}

/** Esqueleto de carregamento no formato da linha de ônibus. */
export function SkeletonRow() {
  return (
    <div class="skel" aria-hidden="true">
      <div class="skel-b skel-num" />
      <div class="skel-col">
        <div class="skel-b skel-l1" />
        <div class="skel-b skel-l2" />
      </div>
    </div>
  );
}

/** Lista de esqueletos; avisa o leitor de tela uma vez só. */
export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Carregando" style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonRow key={i} />
      ))}
    </div>
  );
}
