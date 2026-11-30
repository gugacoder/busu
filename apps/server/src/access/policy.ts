/**
 * Quem pode o quê em `/api/*`, rota a rota. A guarda (auth/route.ts) consulta esta tabela antes de qualquer
 * rota. O que não está aqui exige acesso (em `/api/people`, ser operator): uma rota nova nunca nasce aberta
 * a quem está na fila. O teste test/policy.test.ts falha se uma rota registrada não estiver na tabela.
 */

import type { Standing } from "./state.ts";

/**
 * - `public`: sem sessão; `session`: qualquer sessão, inclusive na fila, recusada ou removida;
 * - `access`: member ou operator; `member`: só member; `operator`: os operators; `fixed`: só o definido por ambiente.
 */
export type Level = "public" | "session" | "access" | "member" | "operator" | "fixed";

export const POLICY: Readonly<Record<string, Level>> = {
  "POST /api/auth/request": "public",
  "POST /api/auth/verify": "public",
  "GET /api/auth/me": "public", // ela mesma responde 401 sem sessão
  "POST /api/auth/logout": "public",
  "POST /api/auth/logout-all": "session",

  "GET /api/invite-optout": "public",
  "POST /api/invite-optout": "public",

  "POST /api/access/request": "session",
  "POST /api/access/cancel": "session",
  "POST /api/access/accept-operator": "session",

  "GET /api/account": "access",
  "PUT /api/account": "access",
  "GET /api/journeys": "access",
  "GET /api/stops/near": "access",
  "GET /api/destinations": "access",
  "GET /api/places/search": "access",
  "GET /api/geocode": "access",

  "GET /api/invites": "member",
  "POST /api/invites": "member",
  "POST /api/invites/cancel": "member",

  "GET /api/people/summary": "operator",
  "GET /api/people/list": "operator",
  "POST /api/people/approve": "operator",
  "POST /api/people/refuse": "operator",
  "POST /api/people/release": "operator",
  "POST /api/people/remove": "operator",
  "POST /api/people/restore": "operator",
  "POST /api/people/invite": "operator",
  "POST /api/people/invite-cancel": "operator",
  "POST /api/people/settings": "operator",
  "POST /api/people/resend": "operator",

  "POST /api/people/promote": "fixed",
  "POST /api/people/promote-cancel": "fixed",
  "POST /api/people/revoke": "fixed",
};

export function levelFor(method: string, path: string): Level {
  const key = `${method === "HEAD" ? "GET" : method} ${path}`;
  if (Object.hasOwn(POLICY, key)) return POLICY[key]!;
  return path.startsWith("/api/people") ? "operator" : "access";
}

export function allows(level: Level, standing: Standing): boolean {
  switch (level) {
    case "public":
    case "session":
      return true;
    case "access":
      return standing !== null;
    case "member":
      return standing === "member";
    case "operator":
      return standing === "operator" || standing === "fixed";
    case "fixed":
      return standing === "fixed";
  }
}
