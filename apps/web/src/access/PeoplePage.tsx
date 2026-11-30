/*
  Ajustes > Pessoas (operators). O servidor confere o papel em cada pedido; aqui só se mostra.
  Desenho por largura:
  - celular: as vagas numa linha, a seção escolhida numa lista suspensa, uma coluna de pessoas;
  - tablet: as seções viram uma coluna à esquerda, com os números, e a lista ocupa o resto;
  - desktop e TV: três colunas; vagas, convites e pausa ficam sempre à vista à direita.
  A seção e a página ficam no endereço (?aba=...&p=...). Nada é guardado no aparelho.
*/
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useSession } from "../auth/session.ts";
import { Banner, Button, Loading } from "../components/controls.tsx";
import { Confirm } from "../components/confirm.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { useOnline } from "../net/useOnline.ts";
import { Link, navigate, useQueryParam } from "../router/router.tsx";
import { useTier } from "../tier/tier.ts";
import { dayText, fetchPeople, fetchSummary, momentText, peopleAction, type PeopleAction, useAccess } from "./access.ts";
import { EmailForm } from "./EmailForm.tsx";
import { BackToSettings, countText } from "./InvitePage.tsx";
import type { HistoryAction, MailStatus, PeopleItem, PeopleList, PeopleSection, PeopleSummary } from "./types.ts";

type Tab = PeopleSection | "settings";

/** Na ordem em que aparecem; `slug` é o nome no endereço. */
const TABS: readonly { tab: Tab; slug: string; label: string }[] = [
  { tab: "queue", slug: "fila", label: "Fila" },
  { tab: "active", slug: "acesso", label: "Com acesso" },
  { tab: "invites", slug: "convites", label: "Convites" },
  { tab: "barred", slug: "recusados", label: "Recusados e removidos" },
  { tab: "operators", slug: "operators", label: "Operators" },
  { tab: "settings", slug: "vagas", label: "Vagas e convites" },
  { tab: "history", slug: "historico", label: "Histórico" },
];

const EMPTY: Record<PeopleSection, string> = {
  queue: "Ninguém na fila",
  active: "Ninguém com acesso ainda",
  invites: "Nenhum convite em aberto",
  barred: "Ninguém recusado ou removido",
  operators: "Nenhum operator",
  history: "Nada no histórico",
};

const ACTIONS: Record<HistoryAction, string> = {
  approve: "aprovou",
  refuse: "recusou",
  release: "liberou",
  remove: "removeu",
  restore: "devolveu o acesso de",
  invite: "convidou",
  invite_cancel: "cancelou o convite de",
  promote: "convidou para ser operator",
  promote_cancel: "cancelou o convite para ser operator de",
  accept_operator: "aceitou ser operator",
  revoke: "revogou o papel de operator de",
  pause: "pausou os convites",
  resume: "retomou os convites",
  settings: "mudou",
};

const MAIL: Partial<Record<MailStatus, string>> = {
  failed: "O e-mail não foi enviado.",
  limited: "O e-mail não foi enviado: limite de envios atingido.",
  optout: "Sem e-mail: a pessoa não quer receber convites. O convite vale mesmo assim.",
  skipped: "Sem e-mail: a pessoa já tem acesso, ou foi recusada ou removida.",
};

interface Question {
  title: string;
  action: string;
  body: ComponentChildren;
  run: () => Promise<string | null>;
}

export function PeoplePage() {
  const access = useAccess();
  const session = useSession();
  const online = useOnline();
  const header = <PageHeader title="Pessoas" action={<BackToSettings />} />;

  if (!online || (!access && session.status === "in" && session.offline)) {
    return (
      <>
        {header}
        <EmptyState title="Pessoas precisa de internet">Nada desta área fica guardado no aparelho. Conecte-se para ver.</EmptyState>
      </>
    );
  }
  if (access?.role !== "operator") {
    return (
      <>
        {header}
        <EmptyState title="Esta área é dos operators">
          <Link href="/ajustes">Voltar para Ajustes</Link>
        </EmptyState>
      </>
    );
  }
  return (
    <>
      {header}
      <People me={session.status === "in" ? session.email : ""} />
    </>
  );
}

function People({ me }: { me: string }) {
  const tier = useTier();
  const wide = tier === "desktop" || tier === "wide";
  const slug = useQueryParam("aba");
  const page = Math.max(1, Math.floor(Number(useQueryParam("p"))) || 1);
  const asked = TABS.find((t) => t.slug === slug)?.tab ?? "queue";
  // no desktop, vagas e convites já estão à vista ao lado
  const tab: Tab = wide && asked === "settings" ? "queue" : asked;
  const label = TABS.find((t) => t.tab === tab)!.label;

  const [summary, setSummary] = useState<PeopleSummary | null>(null);
  const [list, setList] = useState<{ tab: Tab; data: PeopleList } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** Só a resposta do pedido mais novo entra na tela. */
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const [sum, rows] = await Promise.all([fetchSummary(), tab === "settings" ? null : fetchPeople(tab, page)]);
    if (mine !== turn.current) return;
    if (sum.ok) setSummary(sum.data);
    if (rows?.ok) setList({ tab, data: rows.data });
    setFailure(!sum.ok ? sum.message : rows && !rows.ok ? rows.message : null);
  }, [tab, page]);
  useEffect(() => {
    void load();
    return () => {
      turn.current += 1;
    };
  }, [load]);

  const open = (next: Tab, p = 1) => {
    setDone(null);
    setProblem(null);
    const target = TABS.find((t) => t.tab === next)!.slug;
    navigate(`/ajustes/pessoas?aba=${target}${p > 1 ? `&p=${p}` : ""}`, { replace: true });
  };

  /** Faz a ação, recarrega e anuncia. Devolve a mensagem de erro, ou `null`. */
  async function act(action: PeopleAction, body: object, said: string): Promise<string | null> {
    setDone(null);
    setProblem(null);
    const res = await peopleAction(action, body);
    await load();
    if (!res.ok) return res.message;
    setQuestion(null);
    setRevoking(null);
    setDone(said);
    return null;
  }
  /** Uma ação direta, pelo botão da linha: o erro aparece no alto da lista. */
  async function tap(action: PeopleAction, body: object, said: string) {
    if (busy) return;
    setBusy(true);
    setProblem(await act(action, body, said));
    setBusy(false);
    heading.current?.focus(); // a linha do botão pode ter saído da lista
  }
  const confirmed = (action: PeopleAction, body: object, said: string) => async () => {
    const message = await act(action, body, said);
    if (message === null) setTimeout(() => heading.current?.focus());
    return message;
  };

  const rows: RowTools = { summary, busy, tap, ask: setQuestion, confirmed, revoke: setRevoking };

  if (!summary) {
    return failure ? (
      <Banner kind="error" action={{ label: "Tentar de novo", onClick: () => void load() }}>
        {failure}
      </Banner>
    ) : (
      <Loading />
    );
  }

  const count = (t: Tab) => (t === "settings" || t === "history" ? null : summary.counts[t]);
  const tabs = TABS.filter((t) => !(wide && t.tab === "settings"));
  const data = list && list.tab === tab ? list.data : null;

  return (
    <div class="ppl">
      {tier === "mobile" ? (
        <label class="ppl-pick">
          <span>Mostrar</span>
          <select value={tab} onChange={(e) => open(e.currentTarget.value as Tab)}>
            {tabs.map((t) => (
              <option key={t.tab} value={t.tab}>
                {t.label}
                {count(t.tab) !== null ? ` (${count(t.tab)})` : ""}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <nav class="ppl-nav" aria-label="Pessoas">
          {tabs.map((t) => (
            <button type="button" key={t.tab} aria-current={t.tab === tab ? "page" : undefined} onClick={() => open(t.tab)}>
              {t.label}
              {count(t.tab) !== null && <span class="ppl-n">{count(t.tab)}</span>}
            </button>
          ))}
        </nav>
      )}

      <section class="ppl-main" aria-labelledby="h-pessoas">
        <h2 id="h-pessoas" ref={heading} tabIndex={-1}>
          {label}
        </h2>
        {!wide && tab !== "settings" && tab !== "history" && <Seats summary={summary} />}
        <p role="status" class="acc-done">
          {done}
        </p>
        {problem && <Banner kind="error">{problem}</Banner>}
        {failure && (
          <Banner kind="error" action={{ label: "Tentar de novo", onClick: () => void load() }}>
            {failure}
          </Banner>
        )}

        {tab === "invites" && (
          <InviteWithSeat
            me={me}
            summary={summary}
            send={(email) => act("invite", { email }, `Convite criado para ${email}, com vaga reservada.`)}
            release={(email) => act("release", { email }, `${email} foi liberado. Agora dá para convidar.`)}
          />
        )}
        {tab === "operators" && summary.fixed && <Promote ask={setQuestion} confirmed={confirmed} />}

        {tab === "settings" ? (
          <SettingsPanel summary={summary} act={act} />
        ) : !data ? (
          !failure && <Loading />
        ) : data.items.length === 0 ? (
          <EmptyState title={EMPTY[tab]} />
        ) : (
          <>
            <ul class={tab === "history" ? "acc-list hist" : "acc-list"}>
              {data.items.map((item, i) => (
                <Row key={item.id ?? `${item.email}${item.at}${i}`} tab={tab} item={item} tools={rows} />
              ))}
            </ul>
            {data.pages > 1 && (
              <div class="acc-pages">
                <Button disabled={data.page <= 1} onClick={() => open(tab, data.page - 1)}>
                  Anterior
                </Button>
                <span>
                  {data.page} de {data.pages}
                </span>
                <Button disabled={data.page >= data.pages} onClick={() => open(tab, data.page + 1)}>
                  Próxima
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {wide && (
        <aside class="ppl-side" aria-label="Vagas e convites">
          <SettingsPanel summary={summary} act={act} />
        </aside>
      )}

      {question && (
        <Confirm title={question.title} action={question.action} onClose={() => setQuestion(null)} onConfirm={question.run}>
          {question.body}
        </Confirm>
      )}
      {revoking !== null && (
        <Revoke
          email={revoking}
          onClose={() => setRevoking(null)}
          run={async (to, queueOk) => {
            const res = await peopleAction("revoke", { email: revoking, to, queueOk });
            if (!res.ok) return res.code === "no_seat" ? "no_seat" : { error: res.message };
            await load();
            setRevoking(null);
            setDone(`${revoking} não é mais operator.`);
            setTimeout(() => heading.current?.focus());
            return null;
          }}
        />
      )}
    </div>
  );
}

/** "Vagas: 12 de 20 em uso · 2 reservadas · 6 livres" */
function Seats({ summary }: { summary: PeopleSummary }) {
  return (
    <p class="ppl-seats">
      <span>
        <b>
          {summary.taken} de {summary.seats}
        </b>{" "}
        vagas em uso
      </span>
      <span>
        <b>{summary.reserved}</b> {summary.reserved === 1 ? "reservada" : "reservadas"}
      </span>
      <span>
        <b>{summary.free}</b> {summary.free === 1 ? "livre" : "livres"}
      </span>
    </p>
  );
}

interface RowTools {
  summary: PeopleSummary | null;
  busy: boolean;
  tap: (action: PeopleAction, body: object, said: string) => Promise<void>;
  ask: (question: Question) => void;
  confirmed: (action: PeopleAction, body: object, said: string) => () => Promise<string | null>;
  revoke: (email: string) => void;
}

const invitedBy = (item: PeopleItem) => (item.by ? ` Convite de ${item.by}.` : "");

function describe(tab: PeopleSection, item: PeopleItem): string {
  switch (tab) {
    case "queue":
      return (
        `Pedido em ${dayText(item.at)}.${invitedBy(item)}` +
        (item.waiting === "seat" ? " Esperando vaga." : item.waiting === "paused" ? " Chegou com os convites pausados." : "")
      );
    case "active":
      return `Desde ${dayText(item.at)}.${invitedBy(item)}`;
    case "invites":
      return `${item.kind === "operator" ? "Vaga reservada" : "Sem reserva de vaga"} até ${dayText(item.expiresAt!)}.${invitedBy(item)}`;
    case "barred":
      return `${item.status === "refused" ? "Recusado" : "Removido"} em ${dayText(item.at)}.${invitedBy(item)}`;
    case "operators":
      return item.fixed
        ? "Definido na configuração do servidor."
        : item.kind === "promotion"
          ? `Convite até ${dayText(item.expiresAt!)}. Ainda não aceitou.`
          : `Operator desde ${dayText(item.at)}.`;
    case "history":
      return "";
  }
}

function Row({ tab, item, tools }: { tab: PeopleSection; item: PeopleItem; tools: RowTools }) {
  const { email } = item;
  if (tab === "history") {
    const target = email && item.action !== "accept_operator" ? ` ${email}` : "";
    return (
      <li class="acc-row">
        <p>{momentText(item.at)}</p>
        <span>
          <b>{item.by}</b> {ACTIONS[item.action!] ?? item.action}
          {target}
          {item.detail ? (item.action === "settings" ? ` ${item.detail}` : ` (${item.detail})`) : ""}
        </span>
      </li>
    );
  }
  const mail = item.mail ? MAIL[item.mail] : undefined;
  const canResend = (item.mail === "failed" || item.mail === "limited") && (tab !== "operators" || tools.summary?.fixed);
  return (
    <li class="acc-row">
      <b>{email}</b>
      <p>{describe(tab, item)}</p>
      {mail && <p class="acc-mailstate">{mail}</p>}
      <div class="acc-actions">
        {canResend && (
          <Button
            disabled={tools.busy}
            onClick={() =>
              void tools.tap(
                "resend",
                tab === "invites" ? { kind: "invite", id: item.id } : { kind: tab === "operators" ? "promotion" : "approved", email },
                `Reenviando o e-mail para ${email}.`,
              )
            }
          >
            Reenviar<span class="sr-only"> o e-mail para {email}</span>
          </Button>
        )}
        <RowActions tab={tab} item={item} tools={tools} />
      </div>
    </li>
  );
}

function RowActions({ tab, item, tools }: { tab: PeopleSection; item: PeopleItem; tools: RowTools }) {
  const { summary, busy, tap, ask, confirmed } = tools;
  const { email } = item;
  const whom = <span class="sr-only"> {email}</span>;
  const person = <b class="acc-mail">{email}</b>;

  if (tab === "queue") {
    return (
      <>
        <Button variant="primary" disabled={busy} onClick={() => void tap("approve", { email }, `${email} agora tem acesso.`)}>
          Aprovar{whom}
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            ask({
              title: "Recusar este pedido?",
              action: "Recusar",
              body: <p>{person} vai ver a recusa ao entrar e só poderá pedir de novo se um operator liberar. Nenhum e-mail é enviado.</p>,
              run: confirmed("refuse", { email }, `O pedido de ${email} foi recusado.`),
            })
          }
        >
          Recusar{whom}
        </Button>
      </>
    );
  }
  if (tab === "active") {
    return (
      <Button
        disabled={busy}
        onClick={() =>
          ask({
            title: "Remover esta pessoa?",
            action: "Remover",
            body: (
              <p>
                {person} sai de todos os aparelhos agora e perde o acesso, e a vaga fica livre. Os convites pendentes dela são cancelados. Quem
                ela trouxe continua, e os dados da conta não são apagados.
              </p>
            ),
            run: confirmed("remove", { email }, `${email} foi removido.`),
          })
        }
      >
        Remover{whom}
      </Button>
    );
  }
  if (tab === "invites") {
    return (
      <Button
        disabled={busy}
        onClick={() =>
          ask({
            title: "Cancelar este convite?",
            action: "Cancelar convite",
            body: (
              <p>
                {person} não vai mais poder usar este convite{item.kind === "operator" ? ", e a vaga reservada fica livre" : ""}. O link do
                e-mail continua abrindo o app.
              </p>
            ),
            run: confirmed("invite-cancel", { id: item.id }, `O convite de ${email} foi cancelado.`),
          })
        }
      >
        Cancelar{whom}
      </Button>
    );
  }
  if (tab === "barred") {
    return (
      <>
        {item.status === "removed" && (
          <Button disabled={busy} onClick={() => void tap("restore", { email }, `${email} tem acesso de novo.`)}>
            Devolver acesso{whom}
          </Button>
        )}
        <Button disabled={busy} onClick={() => void tap("release", { email }, `${email} pode pedir acesso de novo.`)}>
          Liberar para pedir{whom}
        </Button>
      </>
    );
  }
  if (tab === "operators" && summary?.fixed && !item.fixed) {
    return item.kind === "promotion" ? (
      <Button
        disabled={busy}
        onClick={() =>
          ask({
            title: "Cancelar este convite?",
            action: "Cancelar convite",
            body: <p>{person} não vai mais poder aceitar ser operator.</p>,
            run: confirmed("promote-cancel", { email }, `O convite de ${email} foi cancelado.`),
          })
        }
      >
        Cancelar convite{whom}
      </Button>
    ) : (
      <Button disabled={busy} onClick={() => tools.revoke(email)}>
        Revogar{whom}
      </Button>
    );
  }
  return null;
}

function InviteWithSeat({
  me,
  summary,
  send,
  release,
}: {
  me: string;
  summary: PeopleSummary;
  send: (email: string) => Promise<string | null>;
  release: (email: string) => Promise<string | null>;
}) {
  /** O último e-mail recusado pelo servidor por ter sido recusado ou removido antes. */
  const [barred, setBarred] = useState<string | null>(null);
  return (
    <div class="acc-box">
      <h3>Convidar com vaga reservada</h3>
      {summary.free < 1 ? (
        <p>Não há vaga livre para reservar. Aumente o total em Vagas e convites.</p>
      ) : (
        <EmailForm
          label="E-mail"
          action="Enviar convite"
          busyLabel="Enviando…"
          onSubmit={async (email) => {
            setBarred(null);
            const message = await send(email);
            if (message?.includes("Libere o e-mail")) setBarred(email);
            return message;
          }}
        >
          <p>
            O e-mail do convite vai mostrar o seu endereço, <span class="account-mail">{me}</span>. A vaga fica reservada por 14 dias.
          </p>
        </EmailForm>
      )}
      {barred && (
        <Button
          onClick={async () => {
            if ((await release(barred)) === null) setBarred(null);
          }}
        >
          Liberar {barred}
        </Button>
      )}
    </div>
  );
}

function Promote({ ask, confirmed }: { ask: (q: Question) => void; confirmed: RowTools["confirmed"] }) {
  return (
    <div class="acc-box">
      <h3>Convidar para ser operator</h3>
      <EmailForm
        label="E-mail"
        action="Continuar"
        onSubmit={async (email) => {
          ask({
            title: "Convidar para ser operator?",
            action: "Enviar convite",
            body: (
              <p>
                <b class="acc-mail">{email}</b> vai poder aprovar e remover pessoas, ver os e-mails delas e mudar vagas e convites. A pessoa recebe
                um e-mail e precisa aceitar no app em até 7 dias. Só você pode revogar.
              </p>
            ),
            run: confirmed("promote", { email }, `Convite para ser operator criado para ${email}.`),
          });
          return null;
        }}
      />
    </div>
  );
}

/** Revogar: o fixo escolhe o que acontece com o acesso; sem vaga, o aviso vem antes de confirmar. */
function Revoke({
  email,
  run,
  onClose,
}: {
  email: string;
  run: (to: "member" | "none", queueOk: boolean) => Promise<"no_seat" | { error: string } | null>;
  onClose: () => void;
}) {
  const [to, setTo] = useState<"member" | "none">("member");
  const [noSeat, setNoSeat] = useState(false);
  const queue = to === "member" && noSeat;
  return (
    <Confirm
      title="Revogar este operator?"
      action={queue ? "Revogar e pôr na fila" : "Revogar"}
      onClose={onClose}
      onConfirm={async () => {
        const result = await run(to, queue);
        if (result === "no_seat") {
          setNoSeat(true);
          return null;
        }
        return result ? result.error : null;
      }}
    >
      <p>
        <b class="acc-mail">{email}</b> perde o papel na hora. Os convites pendentes dessa pessoa são cancelados, e as vagas reservadas por eles
        ficam livres.
      </p>
      <fieldset class="acc-choice">
        <legend>E o acesso ao app?</legend>
        <label>
          <input type="radio" name="revogar" checked={to === "member"} onChange={() => setTo("member")} />
          Continua como member (ocupa uma vaga)
        </label>
        <label>
          <input type="radio" name="revogar" checked={to === "none"} onChange={() => setTo("none")} />
          Perde todo o acesso
        </label>
      </fieldset>
      {queue && (
        <Banner kind="warn" title="Não há vaga livre.">
          Se confirmar, esta pessoa vai para a fila e fica sem acesso até ser aprovada.
        </Banner>
      )}
    </Confirm>
  );
}

function NumbersForm({ summary, busy, save }: { summary: PeopleSummary; busy: boolean; save: (body: object) => void }) {
  const [seats, setSeats] = useState(String(summary.seats));
  const [perMember, setPerMember] = useState(String(summary.invitesPerMember));
  const changed = seats !== String(summary.seats) || perMember !== String(summary.invitesPerMember);
  const asNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : text);
  return (
    <form
      class="acc-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save({ seats: asNumber(seats), invitesPerMember: asNumber(perMember) });
      }}
    >
      <label class="acc-number">
        <span>Total de vagas</span>
        <input type="text" inputMode="numeric" maxLength={3} value={seats} onInput={(e) => setSeats(e.currentTarget.value)} />
      </label>
      <label class="acc-number">
        <span>Convites por member</span>
        <input type="text" inputMode="numeric" maxLength={2} value={perMember} onInput={(e) => setPerMember(e.currentTarget.value)} />
      </label>
      <p>Diminuir o total não tira o acesso de ninguém: só não entra gente nova até sobrar vaga.</p>
      <Button type="submit" disabled={busy || !changed}>
        Salvar números
      </Button>
    </form>
  );
}

function SettingsPanel({
  summary,
  act,
}: {
  summary: PeopleSummary;
  act: (action: PeopleAction, body: object, said: string) => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(body: object, said: string) {
    setBusy(true);
    setError(null);
    setError(await act("settings", body, said));
    setBusy(false);
  }

  return (
    <div class="ppl-panel">
      <div class="acc-box">
        <h3>Vagas e convites</h3>
        <Seats summary={summary} />
        {/* se outro operator muda os números, os campos nascem de novo com eles */}
        <NumbersForm
          key={`${summary.seats}-${summary.invitesPerMember}`}
          summary={summary}
          busy={busy}
          save={(body) => void run(body, "Números salvos.")}
        />
        {error && <Banner kind="error">{error}</Banner>}
      </div>
      <div class="acc-box">
        <h3>{summary.paused ? "Convites pausados" : "Convites ativos"}</h3>
        <p>
          {summary.paused
            ? "Members não enviam convites, e quem usar um já enviado vai para a fila. Os convites de operators valem."
            : "Pausar impede convites novos de members, e quem usar um já enviado vai para a fila. Os de operators continuam valendo."}
        </p>
        <Button
          disabled={busy}
          onClick={() => void run({ paused: !summary.paused }, summary.paused ? "Convites retomados." : "Convites pausados.")}
        >
          {summary.paused ? "Retomar convites" : "Pausar convites"}
        </Button>
      </div>
      {summary.counts.queue > 0 && summary.free < 1 && (
        <Banner kind="warn">
          {countText(summary.counts.queue, "pessoa na fila", "pessoas na fila")} e nenhuma vaga livre. Para aprovar, aumente o total.
        </Banner>
      )}
    </div>
  );
}
