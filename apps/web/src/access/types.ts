/* O contrato das rotas de acesso: cópia do que o front usa de apps/server/src/access/contract.ts. */

export type AccessStatus = "active" | "pending" | "refused" | "removed" | "none";
export type AccessRole = "member" | "operator";

export interface AccessInfo {
  status: AccessStatus;
  role?: AccessRole;
  fixed?: true;
  expiresAt?: string;
  invited?: true;
  waitingSeat?: true;
  operatorInvite?: { expiresAt: string };
}

export interface MyInvites {
  left: number;
  total: number;
  paused: boolean;
  sent: { id: string; email: string; sentAt: string; expiresAt: string; cancelled: boolean }[];
}

export type MailStatus = "sending" | "sent" | "failed" | "limited" | "optout" | "skipped";

export type PeopleSection = "queue" | "active" | "invites" | "barred" | "operators" | "history";

export interface PeopleSummary {
  seats: number;
  taken: number;
  reserved: number;
  free: number;
  invitesPerMember: number;
  paused: boolean;
  fixed: boolean;
  counts: Record<PeopleSection, number>;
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

export interface PeopleItem {
  email: string;
  at: string;
  status?: AccessStatus;
  id?: string;
  kind?: AccessRole | "promotion";
  by?: string;
  expiresAt?: string;
  waiting?: "seat" | "paused";
  fixed?: true;
  mail?: MailStatus;
  action?: HistoryAction;
  detail?: string;
}

export interface PeopleList {
  items: PeopleItem[];
  page: number;
  pages: number;
  total: number;
}
