/**
 * O estado do acesso, num documento só (`access`), e as regras puras sobre ele. Quem serializa e grava é
 * service.ts. Nada de Node: a função de HMAC (`hash`) vem de fora.
 *
 * O que vence sai em `prune`, que só depende do relógio: rodar de novo depois de um reinício dá o mesmo.
 */

import type { HistoryAction, MailStatus } from "./contract.ts";

const DAY_MS = 24 * 60 * 60_000;

export const ACCESS_DOC = "access";
export const MAX_QUEUE = 200;
export const QUEUE_TTL_MS = 30 * DAY_MS;
export const INVITE_TTL_MS = 14 * DAY_MS;
export const PROMOTION_TTL_MS = 7 * DAY_MS;
export const RETAINED_TTL_MS = 365 * DAY_MS;
export const HISTORY_TTL_MS = 180 * DAY_MS;
export const MAX_HISTORY = 5000;
/** Envios por member a cada 14 dias: este número, ou o de convites configurado, o que for maior. */
export const MIN_SEND_CAP = 3;
export const MAX_SEATS = 500;
export const MAX_INVITES_PER_MEMBER = 20;
/** Contando o fixo e os convites para ser operator. Limita a reserva de códigos (auth/service.ts). */
export const MAX_OPERATORS = 10;
export const INVITE_MAILS_PER_MAILBOX = 2;
export const INVITE_MAILS_WINDOW_MS = 30 * DAY_MS;
export const MAX_OPT_OUTS = 20_000;
/** No lugar do e-mail de uma conta excluída (histórico e "quem convidou"). */
export const DELETED_MARK = "(conta excluída)";

export interface Person {
  status: "active" | "pending" | "refused" | "removed";
  /** Só com `active`. */
  role?: "member" | "operator";
  /** Quando a situação atual começou (na fila, o dia do pedido). */
  since: number;
  invitedBy?: string;
  /** Só na fila: de quem usou um convite, ou deixou de ser operator sem haver vaga. */
  waiting?: "seat" | "paused";
  /** Convites gastos de vez (os que alguém usou). Os ainda no prazo são contados em `invites`. */
  spent: number;
  /** O e-mail de "aprovado". */
  mail?: MailStatus;
}

/**
 * Convite de member: fica até o fim do prazo mesmo usado ou cancelado, e só então volta (se ninguém usou).
 * Assim, nem a contagem nem o cancelamento dizem a quem convidou o que houve com o convite antes do prazo.
 * Convite de operator: some ao ser usado ou cancelado; enquanto existe, reserva uma vaga.
 */
export interface Invite {
  kind: "member" | "operator";
  /** Vazio quando a conta convidada foi excluída: o convite só conta no limite de quem enviou. */
  email: string;
  by: string;
  createdAt: number;
  expiresAt: number;
  used?: true;
  cancelled?: true;
  mail: MailStatus;
}

export interface Promotion {
  createdAt: number;
  expiresAt: number;
  mail: MailStatus;
}

/** O que sobra de quem saiu, sob um HMAC do e-mail. */
export interface Retained {
  spent: number;
  barred?: "refused" | "removed";
  until: number;
}

export interface HistoryEntry {
  at: number;
  by: string;
  action: HistoryAction;
  target?: string;
  /** Texto do próprio servidor; nunca um e-mail. */
  detail?: string;
}

export interface AccessState {
  version: 1;
  /** Impressão da chave dos HMAC: com outra chave, recusas e limites guardados deixariam de valer. */
  keyCheck: string;
  settings: { seats: number; invitesPerMember: number; paused: boolean };
  people: Record<string, Person>;
  invites: Record<string, Invite>;
  promotions: Record<string, Promotion>;
  retained: Record<string, Retained>;
  /** "Não quero convites": HMAC da caixa -> quando. */
  optOut: Record<string, number>;
  /** E-mails de convite por caixa (HMAC): os instantes dos últimos 30 dias. */
  inviteMails: Record<string, number[]>;
  /** Todos os avisos e convites enviados nas últimas 24 h. */
  noticeTimes: number[];
  /** Sobe a cada pedido novo na fila; `alerts` diz até onde cada operator já foi avisado. */
  queueSeq: number;
  alerts: Record<string, { at: number; seq: number }>;
  history: HistoryEntry[];
}

export interface Rules {
  now: number;
  /** O operator definido por ambiente, se houver. */
  fixed: string | null;
  /** HMAC com a chave do servidor. O primeiro argumento separa os usos. */
  hash: (use: "account" | "mailbox" | "optout" | "check", text: string) => string;
}

export function emptyState(keyCheck: string): AccessState {
  return {
    version: 1,
    keyCheck,
    settings: { seats: 20, invitesPerMember: 3, paused: false },
    people: {},
    invites: {},
    promotions: {},
    retained: {},
    optOut: {},
    inviteMails: {},
    noticeTimes: [],
    queueSeq: 0,
    alerts: {},
    history: [],
  };
}

/* ---------- leitura estrita ---------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isStr = (v: unknown): v is string => typeof v === "string";
const oneOf = (v: unknown, list: readonly unknown[]) => list.includes(v);
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v);
const eachOf = (v: unknown, check: (v: unknown, key: string) => boolean) =>
  isObj(v) && Object.entries(v).every(([key, item]) => check(item, key));
const isMail = (v: unknown) => oneOf(v, ["sending", "sent", "failed", "limited", "optout", "skipped"]);

/** O documento lido do disco, ou um erro. Nada fora do formato é descartado em silêncio. */
export function parseState(v: unknown): AccessState {
  const ok =
    isObj(v) &&
    v["version"] === 1 &&
    isStr(v["keyCheck"]) &&
    isObj(v["settings"]) &&
    isCount(v["settings"]["seats"]) &&
    isCount(v["settings"]["invitesPerMember"]) &&
    typeof v["settings"]["paused"] === "boolean" &&
    eachOf(
      v["people"],
      (p, email) =>
        email.includes("@") &&
        isObj(p) &&
        oneOf(p["status"], ["active", "pending", "refused", "removed"]) &&
        (p["status"] === "active" ? oneOf(p["role"], ["member", "operator"]) : p["role"] === undefined) &&
        isNum(p["since"]) &&
        isCount(p["spent"]) &&
        optional(p["invitedBy"], isStr) &&
        optional(p["waiting"], (w) => oneOf(w, ["seat", "paused"])) &&
        optional(p["mail"], isMail),
    ) &&
    eachOf(
      v["invites"],
      (i) =>
        isObj(i) &&
        oneOf(i["kind"], ["member", "operator"]) &&
        isStr(i["email"]) &&
        isStr(i["by"]) &&
        isNum(i["createdAt"]) &&
        isNum(i["expiresAt"]) &&
        optional(i["used"], (x) => x === true) &&
        optional(i["cancelled"], (x) => x === true) &&
        isMail(i["mail"]),
    ) &&
    eachOf(v["promotions"], (p) => isObj(p) && isNum(p["createdAt"]) && isNum(p["expiresAt"]) && isMail(p["mail"])) &&
    eachOf(
      v["retained"],
      (r) => isObj(r) && isCount(r["spent"]) && isNum(r["until"]) && optional(r["barred"], (b) => oneOf(b, ["refused", "removed"])),
    ) &&
    eachOf(v["optOut"], isNum) &&
    eachOf(v["inviteMails"], (list) => Array.isArray(list) && list.every(isNum)) &&
    Array.isArray(v["noticeTimes"]) &&
    v["noticeTimes"].every(isNum) &&
    isCount(v["queueSeq"]) &&
    eachOf(v["alerts"], (a) => isObj(a) && isNum(a["at"]) && isCount(a["seq"])) &&
    Array.isArray(v["history"]) &&
    v["history"].every(
      (h) => isObj(h) && isNum(h["at"]) && isStr(h["by"]) && isStr(h["action"]) && optional(h["target"], isStr) && optional(h["detail"], isStr),
    );
  if (!ok) throw new Error("o arquivo de acessos (access.json) está fora do formato");
  return v as unknown as AccessState;
}

/* ---------- consultas ---------- */

export type Standing = "fixed" | "operator" | "member" | null;

/** O papel de quem tem acesso; `null` para todos os outros. */
export function standingOf(s: AccessState, email: string, fixed: string | null): Standing {
  if (email === fixed) return "fixed";
  const person = s.people[email];
  return person?.status === "active" ? person.role! : null;
}

export const isOpen = (invite: Invite, now: number) => !invite.used && !invite.cancelled && invite.expiresAt > now;

/** `free` pode ser negativo (o total foi reduzido abaixo do que já está em uso). */
export function seatsOf(s: AccessState, rules: Pick<Rules, "now" | "fixed">) {
  const taken = Object.entries(s.people).filter(([email, p]) => p.role === "member" && email !== rules.fixed).length;
  const reserved = Object.values(s.invites).filter((i) => i.kind === "operator" && isOpen(i, rules.now)).length;
  return { taken, reserved, free: s.settings.seats - taken - reserved };
}

export const queueOf = (s: AccessState) => Object.entries(s.people).filter(([, p]) => p.status === "pending");

export function operatorsOf(s: AccessState, fixed: string | null): string[] {
  const promoted = Object.entries(s.people).filter(([email, p]) => p.role === "operator" && email !== fixed);
  return [...(fixed ? [fixed] : []), ...promoted.map(([email]) => email)];
}

/** Os convites de um member ainda no prazo, usados e cancelados inclusive: é o que ele enviou em 14 dias. */
export const sentBy = (s: AccessState, email: string) =>
  Object.entries(s.invites).filter(([, i]) => i.kind === "member" && i.by === email);

export function invitesLeft(s: AccessState, email: string): number {
  const total = s.settings.invitesPerMember;
  const sent = sentBy(s, email).length;
  return Math.max(0, Math.min(total - (s.people[email]?.spent ?? 0) - sent, Math.max(MIN_SEND_CAP, total) - sent));
}

/* ---------- mudanças ---------- */

export function note(s: AccessState, now: number, by: string, action: HistoryAction, target?: string, detail?: string): void {
  s.history.push({ at: now, by, action, ...(target ? { target } : {}), ...(detail ? { detail } : {}) });
  if (s.history.length > MAX_HISTORY) s.history.splice(0, s.history.length - MAX_HISTORY);
}

function addSpent(s: AccessState, email: string, at: number, rules: Pick<Rules, "hash">): void {
  const person = s.people[email];
  if (person) {
    person.spent += 1;
    return;
  }
  const key = rules.hash("account", email);
  const kept = s.retained[key];
  s.retained[key] = { ...kept, spent: (kept?.spent ?? 0) + 1, until: Math.max(kept?.until ?? 0, at + RETAINED_TTL_MS) };
}

/** Tira o registro da pessoa (fila cancelada, vencida ou liberada), guardando só o contador de convites. */
export function forget(s: AccessState, email: string, at: number, rules: Pick<Rules, "hash">): void {
  const person = s.people[email];
  if (!person) return;
  delete s.people[email];
  if (person.spent > 0) s.retained[rules.hash("account", email)] = { spent: person.spent, until: at + RETAINED_TTL_MS };
}

/** Tira o que venceu e devolve quando a próxima coisa vence. */
export function prune(s: AccessState, rules: Rules): number {
  const { now } = rules;
  let next = Number.POSITIVE_INFINITY;
  /** Já venceu? Se não, entra na conta do próximo vencimento. */
  const over = (at: number) => {
    if (at <= now) return true;
    next = Math.min(next, at);
    return false;
  };
  for (const [id, invite] of Object.entries(s.invites)) {
    if (!over(invite.expiresAt)) continue;
    delete s.invites[id];
    if (invite.kind === "member" && invite.used) addSpent(s, invite.by, invite.expiresAt, rules);
  }
  for (const [email, promotion] of Object.entries(s.promotions)) if (over(promotion.expiresAt)) delete s.promotions[email];
  for (const [email, person] of Object.entries(s.people)) {
    if (person.status === "pending" && over(person.since + QUEUE_TTL_MS)) forget(s, email, person.since + QUEUE_TTL_MS, rules);
  }
  for (const [key, kept] of Object.entries(s.retained)) if (over(kept.until)) delete s.retained[key];
  for (const [key, times] of Object.entries(s.inviteMails)) {
    const recent = times.filter((t) => !over(t + INVITE_MAILS_WINDOW_MS));
    if (recent.length > 0) s.inviteMails[key] = recent;
    else delete s.inviteMails[key];
  }
  s.noticeTimes = s.noticeTimes.filter((t) => !over(t + DAY_MS));
  s.history = s.history.filter((h) => !over(h.at + HISTORY_TTL_MS));
  return next;
}

/** O convite que vale para este e-mail: o que tem vaga reservada primeiro, depois o mais antigo. */
function inviteFor(s: AccessState, email: string, now: number): [string, Invite] | undefined {
  return Object.entries(s.invites)
    .filter(([, i]) => i.email === email && isOpen(i, now))
    .sort(([, a], [, b]) => (a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === "operator" ? -1 : 1))[0];
}

/**
 * `arrive` mudaria algo? Serve para não abrir uma gravação à toa.
 * `asked`: a pessoa pediu acesso de propósito; senão, quem só tem convite para ser operator não entra na fila.
 */
export function wouldArrive(s: AccessState, email: string, rules: Rules, asked: boolean): boolean {
  if (email === rules.fixed) return false;
  const person = s.people[email];
  if (person) {
    if (person.status !== "pending") return false;
    const invite = inviteFor(s, email, rules.now)?.[1];
    // quem já usou um convite (ou deixou de ser operator) e espera só sai da fila com vaga reservada
    return invite !== undefined && (invite.kind === "operator" || (!person.invitedBy && !person.waiting));
  }
  if (s.retained[rules.hash("account", email)]?.barred) return true;
  return asked || s.promotions[email] === undefined || inviteFor(s, email, rules.now) !== undefined;
}

/** Decide a situação de quem provou ser dono do e-mail: entra por convite ou vai para a fila. */
export function arrive(s: AccessState, email: string, rules: Rules, asked: boolean): "ok" | "full" {
  if (!wouldArrive(s, email, rules, asked)) return "ok";
  const { now } = rules;
  const key = rules.hash("account", email);
  const kept = s.retained[key];
  const current = s.people[email];
  const spent = current?.spent ?? kept?.spent ?? 0;

  if (!current && kept?.barred) {
    s.people[email] = { status: kept.barred, since: now, spent };
    delete s.retained[key];
    return "ok";
  }

  const [id, invite] = inviteFor(s, email, now) ?? [];
  let waiting: Person["waiting"];
  if (invite?.kind === "member") {
    const someoneWaits = queueOf(s).some(([, p]) => p.waiting === "seat");
    if (seatsOf(s, rules).free < 1 || someoneWaits) waiting = "seat";
    else if (s.settings.paused) waiting = "paused";
  }

  if (id && invite && !waiting) {
    if (invite.kind === "operator") delete s.invites[id]; // a vaga reservada vira a vaga da pessoa
    else invite.used = true;
    delete s.retained[key];
    s.people[email] = { status: "active", role: "member", since: now, invitedBy: invite.by, spent };
    return "ok";
  }

  if (!current && queueOf(s).length >= MAX_QUEUE) return "full"; // o convite, se houver, continua valendo
  if (invite) invite.used = true;
  delete s.retained[key];
  s.people[email] = {
    status: "pending",
    since: current?.since ?? now,
    spent,
    ...(invite ? { invitedBy: invite.by } : {}),
    ...(waiting ? { waiting } : {}),
  };
  if (!current) s.queueSeq += 1;
  return "ok";
}

/** Cancela os convites ainda abertos que esta pessoa enviou (e solta as vagas que eles reservavam). */
export function cancelInvitesBy(s: AccessState, email: string, now: number): void {
  for (const [id, invite] of Object.entries(s.invites)) {
    if (invite.by !== email || !isOpen(invite, now)) continue;
    if (invite.kind === "operator") delete s.invites[id];
    else invite.cancelled = true;
  }
}

/**
 * Exclusão da conta: some tudo o que leva ao e-mail. Sob um HMAC, por 1 ano, ficam só o contador de
 * convites (os ainda no prazo contam como gastos) e a recusa ou remoção. Devolve se algo mudou.
 */
export function eraseAccount(s: AccessState, email: string, mailbox: string, rules: Rules): boolean {
  const before = JSON.stringify(s);
  const person = s.people[email];
  const sent = sentBy(s, email).length;
  if (person || sent > 0) {
    const key = rules.hash("account", email);
    const kept = s.retained[key];
    const spent = (person?.spent ?? 0) + (kept?.spent ?? 0) + sent;
    const barred = person?.status === "refused" || person?.status === "removed" ? person.status : kept?.barred;
    if (spent > 0 || barred) s.retained[key] = { spent, ...(barred ? { barred } : {}), until: rules.now + RETAINED_TTL_MS };
  }
  delete s.people[email];
  delete s.promotions[email];
  delete s.alerts[email];
  const box = rules.hash("mailbox", mailbox);
  delete s.optOut[box];
  delete s.inviteMails[box];
  for (const [id, invite] of Object.entries(s.invites)) {
    if (invite.by === email || (invite.email === email && invite.kind === "operator")) delete s.invites[id];
    else if (invite.email === email) {
      // continua contando para quem enviou, sem dizer para quem foi
      invite.email = "";
      invite.cancelled = true;
    }
  }
  for (const other of Object.values(s.people)) if (other.invitedBy === email) other.invitedBy = DELETED_MARK;
  for (const entry of s.history) {
    if (entry.by === email) entry.by = DELETED_MARK;
    if (entry.target === email) entry.target = DELETED_MARK;
  }
  return JSON.stringify(s) !== before;
}
