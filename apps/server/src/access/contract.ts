/** Contrato das rotas de acesso: a situação da pessoa, os convites do member e a área "Pessoas". */

export type AccessStatus = "active" | "pending" | "refused" | "removed" | "none";
export type AccessRole = "member" | "operator";

/** A situação de quem está com sessão (em `GET /api/auth/me` e na resposta do código certo). */
export interface AccessInfo {
  /** `none`: sem pedido aberto (vencido, liberado para pedir de novo, ou convidado só para ser operator). */
  status: AccessStatus;
  role?: AccessRole;
  /** O operator definido por `OPERATOR_EMAIL`. */
  fixed?: true;
  /** Só na fila: quando o pedido vence (ISO), se foi por convite e se espera vaga. */
  expiresAt?: string;
  invited?: true;
  waitingSeat?: true;
  /** Há um convite para ser operator, à espera de a pessoa aceitar no app. */
  operatorInvite?: { expiresAt: string };
}

export interface AccessErrorResponse {
  error: string;
  /**
   * `no_access`: sessão válida sem acesso; `forbidden`: o papel não permite; `access_removed` (401): a sessão
   * acabou porque a pessoa perdeu o acesso; os outros (`no_seat`, `barred`...) estão em service.ts.
   */
  reason?: string;
}

/** `GET /api/invites`: só o que o member já sabe. Nada aqui depende da situação de quem foi convidado. */
export interface MyInvitesResponse {
  left: number;
  total: number;
  paused: boolean;
  sent: { id: string; email: string; sentAt: string; expiresAt: string; cancelled: boolean }[];
}

/**
 * O e-mail de um aviso. Não saíram: `failed`, `limited` (cota), `optout` (a pessoa não quer convites) e
 * `skipped` (a pessoa já tem acesso, ou foi recusada ou removida).
 */
export type MailStatus = "sending" | "sent" | "failed" | "limited" | "optout" | "skipped";

export const PEOPLE_SECTIONS = ["queue", "active", "invites", "barred", "operators", "history"] as const;
export type PeopleSection = (typeof PEOPLE_SECTIONS)[number];

export interface PeopleSummary {
  seats: number;
  taken: number;
  reserved: number;
  /** Vagas livres e não reservadas (nunca negativo). */
  free: number;
  invitesPerMember: number;
  paused: boolean;
  /** Quem vê é o operator definido por ambiente: só ele promove e revoga. */
  fixed: boolean;
  counts: Record<PeopleSection, number>;
}

/** Uma linha de qualquer lista de "Pessoas"; cada seção usa os campos que fazem sentido nela. */
export interface PeopleItem {
  email: string;
  at: string;
  status?: AccessStatus;
  id?: string;
  kind?: AccessRole | "promotion";
  /** Quem convidou; no histórico, quem fez. */
  by?: string;
  expiresAt?: string;
  waiting?: "seat" | "paused";
  fixed?: true;
  mail?: MailStatus;
  /** Só no histórico. */
  action?: HistoryAction;
  detail?: string;
}

export interface PeopleListResponse {
  items: PeopleItem[];
  page: number;
  pages: number;
  total: number;
}

export type HistoryAction =
  | "approve"
  | "refuse"
  | "release"
  | "remove"
  | "restore"
  | "invite"
  | "invite_cancel"
  | "promote"
  | "promote_cancel"
  | "accept_operator"
  | "revoke"
  | "pause"
  | "resume"
  | "settings";
