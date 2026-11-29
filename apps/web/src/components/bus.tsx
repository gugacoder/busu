import type { ComponentChildren } from "preact";

/** Número da linha (e, se quiser, a marca "+ nova" de linha que a pessoa não escolheu). */
export function LineNumber({ number, isNew = false }: { number: string; isNew?: boolean }) {
  return (
    <div class="nc">
      <span class="num">{number}</span>
      {isNew && <span class="tagn">+ nova</span>}
    </div>
  );
}

export type DataKind = "live" | "tab" | "old";

const BADGE_TEXT: Record<DataKind, string> = {
  live: "de verdade",
  tab: "só tabela",
  old: "dado antigo",
};

/**
 * Selo da origem do dado. A diferença nunca depende só de cor:
 * "de verdade" é cheio e leva um ponto; "só tabela" é vazado, de borda tracejada; e o texto diz qual é.
 */
export function Badge({ kind, children }: { kind: DataKind; children?: ComponentChildren }) {
  return (
    <span class={`bdg ${kind}`}>
      {kind === "live" && <i aria-hidden="true" />}
      {children ?? BADGE_TEXT[kind]}
    </span>
  );
}

export interface BusRowProps {
  /** "live": ônibus de verdade (borda cheia). "tab": só tabela (borda tracejada). "old": dado antigo. */
  kind: DataKind;
  line: string;
  isNew?: boolean;
  /** Rótulo pequeno do número grande: "previsão" ou "tabela". */
  label?: string;
  /** O número grande: uma hora ("14:08") ou uma distância ("a 5 pontos"). */
  value: string;
  /** Linha de apoio: "a 5 pontos · visto há 40 s". */
  sub?: ComponentChildren;
  /** Nome do sentido, em caixinha. */
  direction?: string;
  /** Onde desce: "desce na Av. Rio Branco · a 270 m" (sem a seta, que o CSS põe). */
  drop?: string;
  /** Marca "pode errar" depois do sub (só para ônibus de verdade). */
  mayErr?: boolean;
  /** A passagem seguinte da mesma linha, pequena: "depois 16:20". */
  after?: string;
  /** Uma marca curta junto do nome da linha (no Explorar: "embarque B"). */
  tag?: string;
  /** Texto do selo, quando não é o padrão do tipo (ex.: "sem sinal"). */
  badge?: string;
  /** Valor comprido ("amanhã 05:18", "estava a 5 pontos às 13:52"): letra menor, pode quebrar. */
  longValue?: boolean;
}

/** Linha de ônibus com destaque grande (Meus trajetos). */
export function BusRow({
  kind,
  line,
  isNew,
  label,
  value,
  sub,
  direction,
  drop,
  mayErr,
  after,
  tag,
  badge,
  longValue,
}: BusRowProps) {
  return (
    <div class={`busr ${kind}`}>
      <LineNumber number={line} isNew={isNew ?? false} />
      <div class="bm">
        <div class="l1">
          <span class={longValue ? "pri long" : "pri"}>
            {label && <small>{label}</small>}
            {value}
          </span>
          <Badge kind={kind}>{badge}</Badge>
        </div>
        {(sub || mayErr) && (
          <div class="sub">
            {sub}
            {mayErr && (
              <>
                {sub ? " · " : ""}
                <span class="may">pode errar</span>
              </>
            )}
          </div>
        )}
        {(direction || after || tag) && (
          <div class="l3">
            {tag && <span class="btag">{tag}</span>}
            {direction && <small class="dado">{direction}</small>}
            {after && <span class="after">{after}</span>}
          </div>
        )}
        {drop && <div class="desce">{drop}</div>}
      </div>
    </div>
  );
}

export interface BusCompactRowProps {
  kind: Exclude<DataKind, "old">;
  line: string;
  value: string;
  sub?: string;
  /** Segunda linha: "desce a 100 m da rodoviária". */
  note?: string;
  direction?: string;
}

/** Linha compacta de ônibus (Explorar). */
export function BusCompactRow({ kind, line, value, sub, note, direction }: BusCompactRowProps) {
  return (
    <div class={`busc ${kind}`}>
      <span class="num">{line}</span>
      <span class="g">
        <b>{value}</b>
        {sub && <small>{sub}</small>}
      </span>
      <span class="r">
        <Badge kind={kind} />
      </span>
      {(note || direction) && (
        <span class="nm">
          {direction && <small class="dado">{direction}</small>}
          {note && <span class="desce">{note}</span>}
        </span>
      )}
    </div>
  );
}
