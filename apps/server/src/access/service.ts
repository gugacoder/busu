/**
 * O acesso ao app: quem entra, a fila, as vagas, os convites e os operators.
 *
 * Toda mudança passa por `change`: uma de cada vez, sobre uma cópia do estado, e a cópia só passa a valer
 * depois de estar no disco. Quem recebe a resposta já tem a mudança gravada, e duas pessoas nunca ocupam
 * a mesma vaga. O papel de quem age é conferido dentro da mudança, não só na rota.
 *
 * Os e-mails saem depois da gravação. A cota de cada um é gasta na mesma mudança que o decidiu, então
 * sobrevive a um reinício; uma falha no envio não desfaz nada, só fica anotada.
 */

import { mailboxKey } from "../auth/email.ts";
import { constantTimeEqual, randomToken } from "../auth/crypto.ts";
import type { DocStore } from "../auth/store.ts";
import {
  approvedMessage,
  inviteMessage,
  type Mailer,
  type MailMessage,
  maskEmail,
  promotionMessage,
  queueMessage,
} from "../mail/mailer.ts";
import type {
  AccessInfo,
  MailStatus,
  MyInvitesResponse,
  PeopleItem,
  PeopleListResponse,
  PeopleSection,
  PeopleSummary,
} from "./contract.ts";
import {
  ACCESS_DOC,
  type AccessState,
  arrive,
  cancelInvitesBy,
  emptyState,
  forget,
  INVITE_MAILS_PER_MAILBOX,
  INVITE_TTL_MS,
  invitesLeft,
  isOpen,
  MAX_INVITES_PER_MEMBER,
  MAX_OPERATORS,
  MAX_OPT_OUTS,
  MAX_SEATS,
  note,
  operatorsOf,
  parseState,
  type Person,
  PROMOTION_TTL_MS,
  prune,
  queueOf,
  QUEUE_TTL_MS,
  type Rules,
  seatsOf,
  sentBy,
  type Standing,
  standingOf,
  wouldArrive,
} from "./state.ts";

export const DEFAULT_NOTICES_PER_DAY = 200;
export const PAGE_SIZE = 20;
/** Um aviso de pedido novo por hora para cada operator. */
export const ALERT_EVERY_MS = 60 * 60_000;

/** Uma recusa com mensagem para a tela. Lançada dentro de `change`, nada é gravado. */
export class AccessError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 429;
  readonly reason: string;
  constructor(status: AccessError["status"], reason: string, message: string) {
    super(message);
    this.name = "AccessError";
    this.status = status;
    this.reason = reason;
  }
}

export interface AccessServiceOptions {
  store: DocStore;
  hash: Rules["hash"];
  /** Já validado e em minúsculas. `null` só fora de produção. */
  operatorEmail: string | null;
  /** O endereço público do app, sem barra no fim: os links dos e-mails saem daqui, nunca do pedido. */
  publicUrl: string;
  mailer: Pick<Mailer, "sendNotice"> | null;
  noticesPerDay?: number;
  /** Na primeira vez (sem documento de acesso), quem já tinha sessão vai para a fila. */
  existingEmails?: () => Promise<string[]>;
  now?: () => number;
  log?: (line: string) => void;
}

export type ResendTarget = { kind: "invite"; id: string } | { kind: "approved" | "promotion"; email: string };

export interface AccessService {
  /** Lê o estado (ou cria o primeiro). Lança se o arquivo está estragado ou a chave é outra: não suba assim. */
  init(): Promise<void>;
  standing(email: string): Promise<Standing>;
  info(email: string): Promise<AccessInfo>;
  /** Depois do código certo: decide se a pessoa entra ou vai para a fila. `false`: a fila está cheia. */
  admit(email: string): Promise<boolean>;
  /** Quem está na fila sem convite e recebeu um passa a valer por ele, sem entrar de novo. */
  refresh(email: string): Promise<void>;
  /** Pedido feito na tela por quem não tem um aberto. */
  requestAccess(email: string): Promise<void>;
  cancelRequest(email: string): Promise<void>;
  acceptOperator(email: string): Promise<void>;

  myInvites(email: string): Promise<MyInvitesResponse>;
  sendInvite(actor: string, email: string): Promise<void>;
  cancelMyInvite(actor: string, id: string): Promise<void>;

  summary(actor: string): Promise<PeopleSummary>;
  list(actor: string, section: PeopleSection, page: number): Promise<PeopleListResponse>;
  approve(actor: string, email: string): Promise<void>;
  refuse(actor: string, email: string): Promise<void>;
  release(actor: string, email: string): Promise<void>;
  remove(actor: string, email: string): Promise<void>;
  restore(actor: string, email: string): Promise<void>;
  inviteWithSeat(actor: string, email: string): Promise<void>;
  cancelInvite(actor: string, id: string): Promise<void>;
  saveSettings(actor: string, next: { seats?: unknown; invitesPerMember?: unknown; paused?: unknown }): Promise<void>;
  resend(actor: string, target: ResendTarget): Promise<void>;

  promote(actor: string, email: string): Promise<void>;
  cancelPromotion(actor: string, email: string): Promise<void>;
  /** `queueOk`: aceita a fila se não houver vaga. Devolve se a pessoa perdeu todo o acesso. */
  revoke(actor: string, email: string, to: "member" | "none", queueOk: boolean): Promise<{ removed: boolean }>;

  /** O link "não quero mais convites" é legítimo? Não diz de quem é. */
  isOptOutToken(token: string): boolean;
  optOut(token: string): Promise<boolean>;
  /** Avisa os operators de pedido novo, se já for hora. Chamado de tempos em tempos (node.ts). */
  tick(): Promise<void>;
  /** Espera as mudanças e os envios em andamento (testes e desligamento). */
  flush(): Promise<void>;
}

interface MailJob {
  to: string;
  message: MailMessage;
  /** Anota o resultado no registro que pediu o e-mail, se ele ainda existir. */
  settle?: (s: AccessState, status: "sent" | "failed") => void;
}

const iso = (at: number) => new Date(at).toISOString();

export function createAccessService(options: AccessServiceOptions): AccessService {
  const { store, hash, operatorEmail: fixed, publicUrl, mailer } = options;
  const clock = options.now ?? Date.now;
  const log = options.log ?? console.warn;
  const noticesPerDay = options.noticesPerDay ?? DEFAULT_NOTICES_PER_DAY;
  const rulesAt = (now: number): Rules => ({ now, fixed, hash });

  let state: AccessState | null = null;
  let nextExpiry = 0;
  let loading: Promise<void> | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  const sending = new Set<Promise<void>>();

  /** O estado que vale agora, sem o que já venceu. */
  function current(now: number): AccessState {
    if (!state) throw new Error("o acesso ainda não foi lido");
    if (now >= nextExpiry) nextExpiry = prune(state, rulesAt(now));
    return state;
  }

  async function load(): Promise<void> {
    const keyCheck = hash("check", "key");
    const doc = await store.readStrict(ACCESS_DOC);
    let next: AccessState;
    if (doc === undefined) {
      next = emptyState(keyCheck);
      const rules = rulesAt(clock());
      // quem já usava o app vai para a fila; os dados guardados ficam onde estão
      for (const email of (await options.existingEmails?.()) ?? []) arrive(next, email, rules, true);
      await store.write(ACCESS_DOC, next, { force: true });
    } else {
      next = parseState(doc);
      const derived = [next.retained, next.optOut, next.inviteMails].some((map) => Object.keys(map).length > 0);
      if (next.keyCheck !== keyCheck && derived) {
        throw new Error("a chave (ACCESS_KEY ou access.key) não é a que gerou o arquivo de acessos; restaure a chave certa");
      }
      next.keyCheck = keyCheck;
      // um envio que estava no meio quando o servidor parou: não se sabe se saiu
      for (const item of [...Object.values(next.people), ...Object.values(next.invites), ...Object.values(next.promotions)]) {
        if (item.mail === "sending") item.mail = "failed";
      }
    }
    // o fixo não precisa de registro (nem ocupa vaga); só o de operator promovido sobrevive a uma troca da variável
    if (fixed && next.people[fixed] && next.people[fixed].role !== "operator") forget(next, fixed, clock(), { hash });
    if (fixed) delete next.promotions[fixed];
    // se a variável mudou, o fixo anterior perdeu o papel: as vagas que ele reservou voltam, como na revogação
    const operators = new Set(operatorsOf(next, fixed));
    for (const [id, invite] of Object.entries(next.invites)) {
      if (invite.kind === "operator" && !operators.has(invite.by)) delete next.invites[id];
    }
    if (JSON.stringify(next) !== JSON.stringify(doc)) await store.write(ACCESS_DOC, next, { force: true });
    state = next;
    nextExpiry = 0;
  }

  function init(): Promise<void> {
    loading ??= load();
    return loading;
  }

  /** Uma mudança: confere e altera uma cópia, grava, e só então ela passa a valer. Uma por vez. */
  function change<T>(
    mutate: (s: AccessState, rules: Rules, jobs: MailJob[]) => T,
    { force = false, when }: { force?: boolean; when?: (s: AccessState, rules: Rules) => boolean } = {},
  ): Promise<T | undefined> {
    const run = async () => {
      await init();
      const rules = rulesAt(clock());
      const before = current(rules.now);
      if (when && !when(before, rules)) return undefined;
      const draft = structuredClone(before);
      const jobs: MailJob[] = [];
      const result = mutate(draft, rules, jobs);
      await store.write(ACCESS_DOC, draft, { force });
      state = draft;
      nextExpiry = 0;
      for (const job of jobs) deliver(job);
      return result;
    };
    const result = chain.then(run, run);
    chain = result.catch(() => undefined);
    return result;
  }

  /* ---------- e-mails ---------- */

  function deliver(job: MailJob): void {
    const work = (async () => {
      let status: "sent" | "failed" = "sent";
      try {
        await mailer!.sendNotice(job.to, job.message);
      } catch (error) {
        status = "failed";
        log(`aviso por e-mail: falhou para ${maskEmail(job.to)} (${error instanceof Error ? error.message : String(error)})`);
      }
      if (!job.settle) return;
      await change((s) => job.settle!(s, status), { force: true }).catch(() => {
        log("aviso por e-mail: não consegui anotar o resultado do envio");
      });
    })();
    sending.add(work);
    void work.finally(() => sending.delete(work));
  }

  /** Gasta a cota e devolve "sending", ou diz por que o e-mail não sai. `invite`: vale o limite por caixa. */
  function spend(s: AccessState, to: string, now: number, invite: boolean): MailStatus {
    if (!mailer) return "failed";
    const box = hash("mailbox", mailboxKey(to));
    if (invite && s.optOut[box] !== undefined) return "optout";
    if (s.noticeTimes.length >= noticesPerDay) return "limited";
    if (invite) {
      const times = s.inviteMails[box] ?? [];
      if (times.length >= INVITE_MAILS_PER_MAILBOX) return "limited";
      s.inviteMails[box] = [...times, now];
    }
    s.noticeTimes.push(now);
    return "sending";
  }

  function optOutUrl(email: string): string {
    const box = hash("mailbox", mailboxKey(email));
    return `${publicUrl}/api/invite-optout?t=${box}${hash("optout", box)}`;
  }

  function mailInvite(s: AccessState, id: string, rules: Rules, jobs: MailJob[]): void {
    const invite = s.invites[id]!;
    // a quem já tem acesso, ou foi recusado ou removido, o convite não serve: não vai e-mail
    const status = s.people[invite.email]?.status;
    const useless =
      invite.email === fixed || (status !== undefined && status !== "pending") || s.retained[hash("account", invite.email)]?.barred;
    invite.mail = useless ? "skipped" : spend(s, invite.email, rules.now, true);
    if (invite.mail !== "sending") return;
    jobs.push({
      to: invite.email,
      message: inviteMessage({
        by: invite.by,
        url: publicUrl,
        optOutUrl: optOutUrl(invite.email),
        expiresAt: invite.expiresAt,
        reserved: invite.kind === "operator",
      }),
      settle: (after, result) => {
        const item = after.invites[id];
        if (item?.mail === "sending") item.mail = result;
      },
    });
  }

  function mailApproved(s: AccessState, email: string, rules: Rules, jobs: MailJob[]): void {
    const person = s.people[email]!;
    person.mail = spend(s, email, rules.now, false);
    if (person.mail !== "sending") return;
    jobs.push({
      to: email,
      message: approvedMessage(publicUrl),
      settle: (after, result) => {
        const item = after.people[email];
        if (item?.mail === "sending") item.mail = result;
      },
    });
  }

  function mailPromotion(s: AccessState, email: string, rules: Rules, jobs: MailJob[]): void {
    const promotion = s.promotions[email]!;
    promotion.mail = spend(s, email, rules.now, true);
    if (promotion.mail !== "sending") return;
    jobs.push({
      to: email,
      message: promotionMessage({ url: publicUrl, optOutUrl: optOutUrl(email), expiresAt: promotion.expiresAt }),
      settle: (after, result) => {
        const item = after.promotions[email];
        if (item?.mail === "sending") item.mail = result;
      },
    });
  }

  function alertsDue(s: AccessState, now: number): string[] {
    if (!mailer || s.noticeTimes.length >= noticesPerDay || queueOf(s).length === 0) return [];
    return operatorsOf(s, fixed).filter((email) => {
      const last = s.alerts[email];
      return (last?.seq ?? 0) < s.queueSeq && (!last || now - last.at >= ALERT_EVERY_MS);
    });
  }

  async function tick(): Promise<void> {
    try {
      await change(
        (s, rules, jobs) => {
          for (const email of alertsDue(s, rules.now)) {
            if (spend(s, email, rules.now, false) !== "sending") continue;
            s.alerts[email] = { at: rules.now, seq: s.queueSeq };
            jobs.push({ to: email, message: queueMessage(queueOf(s).length, publicUrl) });
          }
        },
        { when: (s, rules) => alertsDue(s, rules.now).length > 0 },
      );
    } catch (error) {
      log(`aviso de pedido novo: não saiu (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  /* ---------- quem pode o quê, conferido dentro da mudança ---------- */

  const forbidden = () => new AccessError(403, "forbidden", "Esta área não está disponível para a sua conta.");

  function needOperator(s: AccessState, actor: string): Standing {
    const standing = standingOf(s, actor, fixed);
    if (standing !== "fixed" && standing !== "operator") throw forbidden();
    return standing;
  }
  function needFixed(s: AccessState, actor: string): void {
    if (standingOf(s, actor, fixed) !== "fixed") throw forbidden();
  }
  function needMember(s: AccessState, actor: string): void {
    if (standingOf(s, actor, fixed) !== "member") throw forbidden();
  }
  function needSeat(s: AccessState, rules: Rules): void {
    if (seatsOf(s, rules).free < 1) {
      throw new AccessError(409, "no_seat", "Não há vaga livre. Aumente o total em Vagas e convites e tente de novo.");
    }
  }
  function personWith(s: AccessState, email: string, ...statuses: Person["status"][]): Person {
    const person = email === fixed ? undefined : s.people[email];
    if (!person || !statuses.includes(person.status)) {
      throw new AccessError(409, "changed", "A situação desta pessoa mudou. Veja a lista atualizada.");
    }
    return person;
  }
  /** Recusa ou remoção, no registro da pessoa ou no que ficou depois de ela excluir a conta. */
  const isBarred = (s: AccessState, email: string) =>
    ["refused", "removed"].includes(s.people[email]?.status ?? "") || s.retained[hash("account", email)]?.barred !== undefined;
  function needNotBarred(s: AccessState, email: string): void {
    if (isBarred(s, email)) {
      throw new AccessError(409, "barred", "Esta pessoa foi recusada ou removida. Libere o e-mail antes.");
    }
  }

  const ready = async () => {
    await init();
    const now = clock();
    return { s: current(now), rules: rulesAt(now) };
  };

  /** Tira o acesso: os convites abertos que a pessoa enviou e o convite para ser operator caem junto. */
  function bar(s: AccessState, email: string, person: Person, status: "refused" | "removed", rules: Rules): void {
    s.people[email] = {
      status,
      since: rules.now,
      spent: person.spent,
      ...(person.invitedBy ? { invitedBy: person.invitedBy } : {}),
    };
    cancelInvitesBy(s, email, rules.now);
    delete s.promotions[email];
    delete s.alerts[email];
  }

  return {
    init,

    async standing(email) {
      return standingOf((await ready()).s, email, fixed);
    },

    async info(email) {
      const { s } = await ready();
      const standing = standingOf(s, email, fixed);
      const promotion = s.promotions[email];
      const operatorInvite = promotion ? { operatorInvite: { expiresAt: iso(promotion.expiresAt) } } : {};
      if (standing === "fixed") return { status: "active", role: "operator", fixed: true };
      if (standing) return { status: "active", role: standing, ...operatorInvite };
      const person = s.people[email];
      if (person?.status !== "pending") return { status: person?.status ?? "none", ...operatorInvite };
      return {
        status: "pending",
        expiresAt: iso(person.since + QUEUE_TTL_MS),
        ...(person.invitedBy ? { invited: true as const } : {}),
        ...(person.waiting === "seat" ? { waitingSeat: true as const } : {}),
        ...operatorInvite,
      };
    },

    async admit(email) {
      const outcome = await change((s, rules) => arrive(s, email, rules, false), {
        when: (s, rules) => wouldArrive(s, email, rules, false),
      });
      void tick();
      return outcome !== "full";
    },

    async refresh(email) {
      const pending = (s: AccessState, rules: Rules) => s.people[email]?.status === "pending" && wouldArrive(s, email, rules, false);
      const { s, rules } = await ready();
      if (pending(s, rules)) await change((draft, at) => void arrive(draft, email, at, false), { when: pending });
    },

    async requestAccess(email) {
      const outcome = await change((s, rules) => arrive(s, email, rules, true), {
        when: (s, rules) => wouldArrive(s, email, rules, true),
      });
      if (outcome === "full") {
        throw new AccessError(409, "queue_full", "A fila está cheia agora. Seu pedido não foi guardado; tente de novo em alguns dias.");
      }
      void tick();
    },

    async cancelRequest(email) {
      await change(
        (s, rules) => {
          personWith(s, email, "pending");
          forget(s, email, rules.now, rules);
        },
        { force: true },
      );
    },

    async acceptOperator(email) {
      await change((s, rules) => {
        if (!s.promotions[email] || email === fixed || isBarred(s, email)) {
          throw new AccessError(409, "no_invite", "Este convite não vale mais.");
        }
        const kept = s.retained[hash("account", email)];
        delete s.retained[hash("account", email)];
        const person = s.people[email];
        s.people[email] = {
          status: "active",
          role: "operator",
          since: rules.now,
          spent: person?.spent ?? kept?.spent ?? 0,
          ...(person?.invitedBy ? { invitedBy: person.invitedBy } : {}),
        };
        delete s.promotions[email];
        // a vaga que um operator tinha reservado para esta pessoa volta
        for (const [id, invite] of Object.entries(s.invites)) {
          if (invite.kind === "operator" && invite.email === email) delete s.invites[id];
        }
        s.alerts[email] = { at: 0, seq: s.queueSeq }; // só é avisado do que chegar daqui em diante
        note(s, rules.now, email, "accept_operator", email);
      });
    },

    /* ---------- convites de member ---------- */

    async myInvites(email) {
      const { s } = await ready();
      needMember(s, email);
      return {
        left: invitesLeft(s, email),
        total: s.settings.invitesPerMember,
        paused: s.settings.paused,
        sent: sentBy(s, email)
          .filter(([, invite]) => invite.email !== "")
          .sort(([, a], [, b]) => b.createdAt - a.createdAt)
          .map(([id, invite]) => ({
            id,
            email: invite.email,
            sentAt: iso(invite.createdAt),
            expiresAt: iso(invite.expiresAt),
            // o que a própria pessoa cancelou (ou um operator); nunca o que o convidado fez
            cancelled: invite.cancelled === true,
          })),
      };
    },

    async sendInvite(actor, email) {
      const id = randomToken();
      await change((s, rules, jobs) => {
        needMember(s, actor);
        // nada aqui olha a situação de `email`: a resposta e o gasto são iguais para qualquer um
        if (s.settings.paused) throw new AccessError(409, "paused", "Os convites estão pausados agora.");
        if (email === actor) throw new AccessError(400, "self", "Este é o seu próprio e-mail.");
        if (sentBy(s, actor).some(([, i]) => i.email === email && !i.cancelled)) {
          throw new AccessError(409, "repeated", "Você já enviou um convite para este e-mail. Ele ainda está no prazo.");
        }
        if (invitesLeft(s, actor) < 1) throw new AccessError(409, "no_invites", "Você não tem convites agora.");
        s.invites[id] = {
          kind: "member",
          email,
          by: actor,
          createdAt: rules.now,
          expiresAt: rules.now + INVITE_TTL_MS,
          mail: "skipped",
        };
        mailInvite(s, id, rules, jobs);
        note(s, rules.now, actor, "invite", email);
      });
    },

    async cancelMyInvite(actor, id) {
      await change(
        (s, rules) => {
          needMember(s, actor);
          const invite = Object.hasOwn(s.invites, id) ? s.invites[id] : undefined;
          if (!invite || invite.kind !== "member" || invite.by !== actor || invite.email === "") {
            throw new AccessError(404, "not_found", "Este convite não existe mais.");
          }
          if (invite.cancelled) return;
          // usado ou não, o resultado é o mesmo para quem cancela; e nada volta antes do fim do prazo
          invite.cancelled = true;
          note(s, rules.now, actor, "invite_cancel", invite.email);
        },
        { force: true },
      );
    },

    /* ---------- "Pessoas" ---------- */

    async summary(actor) {
      const { s, rules } = await ready();
      const standing = needOperator(s, actor);
      const { taken, reserved, free } = seatsOf(s, rules);
      const people = Object.entries(s.people).filter(([email]) => email !== fixed);
      return {
        ...s.settings,
        taken,
        reserved,
        free: Math.max(0, free),
        fixed: standing === "fixed",
        counts: {
          queue: queueOf(s).length,
          active: taken,
          invites: Object.values(s.invites).filter((i) => isOpen(i, rules.now)).length,
          barred: people.filter(([, p]) => p.status === "refused" || p.status === "removed").length,
          operators: operatorsOf(s, fixed).length + Object.keys(s.promotions).length,
          history: s.history.length,
        },
      };
    },

    async list(actor, section, page) {
      const { s, rules } = await ready();
      needOperator(s, actor);
      const people = Object.entries(s.people).filter(([email]) => email !== fixed);
      const row = ([email, p]: [string, Person]): PeopleItem => ({
        email,
        at: iso(p.since),
        status: p.status,
        ...(p.invitedBy ? { by: p.invitedBy } : {}),
        ...(p.waiting ? { waiting: p.waiting } : {}),
        ...(p.mail ? { mail: p.mail } : {}),
      });
      const newest = (a: PeopleItem, b: PeopleItem) => b.at.localeCompare(a.at);
      const rows: Record<PeopleSection, () => PeopleItem[]> = {
        // convidados (e quem espera vaga) primeiro; dentro de cada grupo, por ordem de chegada
        queue: () =>
          queueOf(s)
            .map(row)
            .sort((a, b) => Number(Boolean(b.by ?? b.waiting)) - Number(Boolean(a.by ?? a.waiting)) || a.at.localeCompare(b.at)),
        active: () =>
          people
            .filter(([, p]) => p.role === "member")
            .map(row)
            .sort(newest),
        invites: () =>
          Object.entries(s.invites)
            .filter(([, i]) => isOpen(i, rules.now))
            .map(([id, i]) => ({
              id,
              email: i.email,
              by: i.by,
              kind: i.kind,
              at: iso(i.createdAt),
              expiresAt: iso(i.expiresAt),
              mail: i.mail,
            }))
            .sort(newest),
        barred: () =>
          people
            .filter(([, p]) => p.status === "refused" || p.status === "removed")
            .map(row)
            .sort(newest),
        operators: () => [
          ...(fixed ? [{ email: fixed, at: "", fixed: true as const }] : []),
          ...people
            .filter(([, p]) => p.role === "operator")
            .map(([email, p]) => ({ email, at: iso(p.since), kind: "operator" as const })),
          ...Object.entries(s.promotions).map(([email, p]) => ({
            email,
            at: iso(p.createdAt),
            expiresAt: iso(p.expiresAt),
            kind: "promotion" as const,
            mail: p.mail,
          })),
        ],
        history: () =>
          s.history
            .map((h) => ({
              email: h.target ?? "",
              at: iso(h.at),
              by: h.by,
              action: h.action,
              ...(h.detail ? { detail: h.detail } : {}),
            }))
            .reverse(),
      };
      const all = rows[section]();
      const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const at = Math.min(Math.max(1, page), pages);
      return { items: all.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE), page: at, pages, total: all.length };
    },

    async approve(actor, email) {
      await change((s, rules, jobs) => {
        needOperator(s, actor);
        const person = personWith(s, email, "pending");
        needSeat(s, rules);
        s.people[email] = {
          status: "active",
          role: "member",
          since: rules.now,
          spent: person.spent,
          ...(person.invitedBy ? { invitedBy: person.invitedBy } : {}),
        };
        mailApproved(s, email, rules, jobs);
        note(s, rules.now, actor, "approve", email);
      });
    },

    async refuse(actor, email) {
      await change(
        (s, rules) => {
          needOperator(s, actor);
          bar(s, email, personWith(s, email, "pending"), "refused", rules);
          note(s, rules.now, actor, "refuse", email);
        },
        { force: true },
      );
    },

    async release(actor, email) {
      await change((s, rules) => {
        needOperator(s, actor);
        const key = hash("account", email);
        if (s.retained[key]?.barred) {
          // a conta foi excluída: só há o registro sob HMAC
          const { barred: _, ...kept } = s.retained[key];
          if (kept.spent > 0) s.retained[key] = kept;
          else delete s.retained[key];
        } else {
          personWith(s, email, "refused", "removed");
          forget(s, email, rules.now, rules);
        }
        note(s, rules.now, actor, "release", email);
      });
    },

    async remove(actor, email) {
      await change(
        (s, rules) => {
          needOperator(s, actor);
          const person = personWith(s, email, "active");
          // operator sai por "revogar", que é só do fixo
          if (person.role !== "member") throw forbidden();
          bar(s, email, person, "removed", rules);
          note(s, rules.now, actor, "remove", email);
        },
        { force: true },
      );
    },

    async restore(actor, email) {
      await change((s, rules) => {
        needOperator(s, actor);
        const person = personWith(s, email, "removed");
        needSeat(s, rules);
        s.people[email] = { ...person, status: "active", role: "member", since: rules.now };
        note(s, rules.now, actor, "restore", email);
      });
    },

    async inviteWithSeat(actor, email) {
      const id = randomToken();
      await change((s, rules, jobs) => {
        needOperator(s, actor);
        if (standingOf(s, email, fixed)) throw new AccessError(409, "has_access", "Esta pessoa já tem acesso.");
        needNotBarred(s, email);
        if (s.people[email]) throw new AccessError(409, "in_queue", "Esta pessoa já está na fila. Aprove o pedido dela em Fila.");
        if (Object.values(s.invites).some((i) => i.kind === "operator" && i.email === email && isOpen(i, rules.now))) {
          throw new AccessError(409, "repeated", "Esta pessoa já tem um convite com vaga reservada.");
        }
        needSeat(s, rules);
        s.invites[id] = {
          kind: "operator",
          email,
          by: actor,
          createdAt: rules.now,
          expiresAt: rules.now + INVITE_TTL_MS,
          mail: "skipped",
        };
        mailInvite(s, id, rules, jobs);
        note(s, rules.now, actor, "invite", email, "com vaga reservada");
      });
    },

    async cancelInvite(actor, id) {
      await change(
        (s, rules) => {
          needOperator(s, actor);
          const invite = Object.hasOwn(s.invites, id) ? s.invites[id] : undefined;
          if (!invite || !isOpen(invite, rules.now)) throw new AccessError(404, "not_found", "Este convite não vale mais.");
          if (invite.kind === "operator") delete s.invites[id];
          else invite.cancelled = true;
          note(s, rules.now, actor, "invite_cancel", invite.email);
        },
        { force: true },
      );
    },

    async saveSettings(actor, next) {
      const number = (value: unknown, max: number, name: string): number | undefined => {
        if (value === undefined) return undefined;
        if (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max) return value as number;
        throw new AccessError(400, "invalid", `${name}: use um número inteiro de 0 a ${max}.`);
      };
      const seats = number(next.seats, MAX_SEATS, "Total de vagas");
      const invitesPerMember = number(next.invitesPerMember, MAX_INVITES_PER_MEMBER, "Convites por member");
      const paused = next.paused;
      if (paused !== undefined && typeof paused !== "boolean") throw new AccessError(400, "invalid", "Pausa inválida.");
      await change((s, rules) => {
        needOperator(s, actor);
        const old = s.settings;
        if (seats !== undefined && seats !== old.seats) {
          note(s, rules.now, actor, "settings", undefined, `total de vagas: de ${old.seats} para ${seats}`);
          old.seats = seats;
        }
        if (invitesPerMember !== undefined && invitesPerMember !== old.invitesPerMember) {
          note(s, rules.now, actor, "settings", undefined, `convites por member: de ${old.invitesPerMember} para ${invitesPerMember}`);
          old.invitesPerMember = invitesPerMember;
        }
        if (paused !== undefined && paused !== old.paused) {
          note(s, rules.now, actor, paused ? "pause" : "resume");
          old.paused = paused;
        }
      }, { force: true }); // pausar e diminuir o total precisam funcionar sempre; isto quase não ocupa espaço
    },

    async resend(actor, target) {
      const again = (mail: MailStatus | undefined) => {
        if (mail !== "failed" && mail !== "limited") {
          throw new AccessError(409, "changed", "Este e-mail não precisa ser reenviado. Veja a lista atualizada.");
        }
      };
      const status = await change((s, rules, jobs) => {
        needOperator(s, actor);
        if (target.kind === "invite") {
          const invite = Object.hasOwn(s.invites, target.id) ? s.invites[target.id] : undefined;
          if (!invite || !isOpen(invite, rules.now)) throw new AccessError(404, "not_found", "Este convite não vale mais.");
          again(invite.mail);
          mailInvite(s, target.id, rules, jobs);
          return invite.mail;
        }
        if (target.kind === "promotion") {
          needFixed(s, actor);
          const promotion = s.promotions[target.email];
          if (!promotion) throw new AccessError(404, "not_found", "Este convite não vale mais.");
          again(promotion.mail);
          mailPromotion(s, target.email, rules, jobs);
          return promotion.mail;
        }
        const person = personWith(s, target.email, "active");
        again(person.mail);
        mailApproved(s, target.email, rules, jobs);
        return person.mail;
      });
      if (status === "limited") throw new AccessError(429, "limited", "O limite de e-mails foi atingido. Tente de novo mais tarde.");
      if (status === "failed") throw new AccessError(409, "mail_off", "O envio de e-mail não está configurado.");
    },

    /* ---------- só o fixo ---------- */

    async promote(actor, email) {
      await change((s, rules, jobs) => {
        needFixed(s, actor);
        const standing = standingOf(s, email, fixed);
        if (standing === "fixed" || standing === "operator") {
          throw new AccessError(409, "is_operator", "Esta pessoa já é operator.");
        }
        needNotBarred(s, email);
        if (s.promotions[email]) throw new AccessError(409, "repeated", "Esta pessoa já tem um convite para ser operator.");
        if (operatorsOf(s, fixed).length + Object.keys(s.promotions).length >= MAX_OPERATORS) {
          throw new AccessError(409, "too_many", `O limite é de ${MAX_OPERATORS} operators, contando os convites.`);
        }
        s.promotions[email] = { createdAt: rules.now, expiresAt: rules.now + PROMOTION_TTL_MS, mail: "failed" };
        mailPromotion(s, email, rules, jobs);
        note(s, rules.now, actor, "promote", email);
      });
    },

    async cancelPromotion(actor, email) {
      await change(
        (s, rules) => {
          needFixed(s, actor);
          if (!s.promotions[email]) throw new AccessError(404, "not_found", "Este convite não vale mais.");
          delete s.promotions[email];
          note(s, rules.now, actor, "promote_cancel", email);
        },
        { force: true },
      );
    },

    async revoke(actor, email, to, queueOk) {
      const result = await change(
        (s, rules) => {
          needFixed(s, actor);
          const person = personWith(s, email, "active");
          if (person.role !== "operator") throw new AccessError(409, "changed", "Esta pessoa não é operator.");
          if (to === "none") {
            bar(s, email, person, "removed", rules);
            note(s, rules.now, actor, "revoke", email, "perdeu todo o acesso");
            return { removed: true };
          }
          cancelInvitesBy(s, email, rules.now); // antes de contar: pode soltar uma vaga
          delete s.alerts[email];
          const hasSeat = seatsOf(s, rules).free >= 1;
          if (!hasSeat && !queueOk) {
            throw new AccessError(409, "no_seat", "Não há vaga livre: ao revogar, esta pessoa vai para a fila e perde o acesso até ser aprovada.");
          }
          const kept = { since: rules.now, spent: person.spent, ...(person.invitedBy ? { invitedBy: person.invitedBy } : {}) };
          // fora do limite da fila de propósito: revogar funciona sempre
          s.people[email] = hasSeat
            ? { status: "active", role: "member", ...kept }
            : { status: "pending", waiting: "seat", ...kept };
          note(s, rules.now, actor, "revoke", email, hasSeat ? "continua como member" : "foi para a fila");
          return { removed: false };
        },
        { force: true },
      );
      return result!;
    },

    /* ---------- "não quero mais convites" ---------- */

    isOptOutToken(token) {
      return /^[0-9a-f]{64}$/.test(token) && constantTimeEqual(hash("optout", token.slice(0, 32)), token.slice(32));
    },

    async optOut(token) {
      if (!this.isOptOutToken(token)) return false;
      const box = token.slice(0, 32);
      await change(
        (s, rules) => {
          if (Object.keys(s.optOut).length >= MAX_OPT_OUTS) {
            throw new AccessError(409, "full", "Não foi possível guardar a sua escolha agora. Escreva para o contato do app.");
          }
          s.optOut[box] = rules.now;
        },
        { force: true, when: (s) => s.optOut[box] === undefined },
      );
      return true;
    },

    tick,

    async flush() {
      for (;;) {
        await chain;
        if (sending.size === 0) return;
        await Promise.all(sending);
      }
    },
  };
}
