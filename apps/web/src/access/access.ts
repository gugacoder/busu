/* As chamadas do acesso (convites e "Pessoas"). Nada daqui é guardado no aparelho nem no service worker. */
import { accessStore, authCall, type AuthResult, reportStatus } from "../auth/session.ts";
import { useStore } from "../lib/store.ts";
import type { AccessInfo, MyInvites, PeopleList, PeopleSection, PeopleSummary } from "./types.ts";

/** O papel e os convites de quem está com acesso; `null` sem rede ou sem sessão. */
export function useAccess(): AccessInfo | null {
  return useStore(accessStore);
}

async function call<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<AuthResult<T>> {
  const res = await authCall<T>(method, url, body);
  if (!res.ok) reportStatus(res.status);
  return res;
}

export const fetchMyInvites = () => call<MyInvites>("GET", "/api/invites");
export const sendInvite = (email: string) => call<object>("POST", "/api/invites", { email });
export const cancelMyInvite = (id: string) => call<object>("POST", "/api/invites/cancel", { id });

export const requestAccess = () => call<object>("POST", "/api/access/request", {});
export const cancelRequest = () => call<object>("POST", "/api/access/cancel", {});
export const acceptOperator = () => call<object>("POST", "/api/access/accept-operator", {});

export const fetchSummary = () => call<PeopleSummary>("GET", "/api/people/summary");
export const fetchPeople = (section: PeopleSection, page: number) =>
  call<PeopleList>("GET", `/api/people/list?section=${section}&page=${page}`);

export type PeopleAction =
  | "approve"
  | "refuse"
  | "release"
  | "remove"
  | "restore"
  | "invite"
  | "invite-cancel"
  | "settings"
  | "resend"
  | "promote"
  | "promote-cancel"
  | "revoke";

export const peopleAction = (action: PeopleAction, body: object) => call<object>("POST", `/api/people/${action}`, body);

/** "29/11/2026" */
export const dayText = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");
/** "29/11/2026, 14:05" */
export const momentText = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
