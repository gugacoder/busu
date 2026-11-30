/**
 * Rotas do acesso: a própria situação, os convites do member, "Pessoas" e a página "não quero mais
 * convites". Quem pode chamar cada uma está em policy.ts, conferido pela guarda; o serviço confere de novo
 * dentro de cada mudança. Os e-mails vão sempre no corpo, nunca no endereço.
 */

import type { Context, Hono } from "hono";
import { normalizeEmail } from "../auth/email.ts";
import { readJsonBody } from "../auth/route.ts";
import type { AuthService } from "../auth/service.ts";
import { StorageFullError } from "../auth/store.ts";
import { type AccessErrorResponse, PEOPLE_SECTIONS, type PeopleSection } from "./contract.ts";
import { AccessError, type AccessService } from "./service.ts";

type Body = Record<string, unknown>;

/**
 * A página do link dos e-mails de convite, sem script e sem nada de fora. O GET só mostra o botão: leitores
 * de e-mail abrem links sozinhos. O POST vem desta mesma página, então a proteção CSRF vale sem exceção
 * (por isso `same-origin`: com `no-referrer`, o navegador mandaria `Origin: null`).
 */
function optOutPage(c: Context, status: 200 | 400 | 409, title: string, text: string, token?: string): Response {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "same-origin");
  c.header("X-Robots-Tag", "noindex");
  c.header(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  const form = token
    ? `<form method="post" action="/api/invite-optout"><input type="hidden" name="t" value="${token}"><button>Não quero mais convites</button></form>`
    : "";
  return c.html(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Busu</title>` +
      `<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:30rem;margin:12vh auto 0;padding:0 20px}` +
      `h1{font-size:1.35rem;line-height:1.25}button{font:inherit;font-weight:700;min-height:48px;width:100%;margin-top:.5rem}</style></head>` +
      `<body><main><h1>${title}</h1><p>${text}</p>${form}</main></body></html>`,
    status,
  );
}

export function registerAccessRoutes(app: Hono, access: AccessService, auth: AuthService): void {
  const me = (c: Context) => c.get("accountEmail");

  /** Roda a ação e transforma as recusas conhecidas em resposta. */
  async function answer<T extends object>(c: Context, action: () => Promise<T | void>): Promise<Response> {
    try {
      return c.json((await action()) ?? { ok: true });
    } catch (error) {
      if (error instanceof AccessError) {
        return c.json<AccessErrorResponse>({ error: error.message, reason: error.reason }, error.status);
      }
      if (error instanceof StorageFullError) {
        return c.json<AccessErrorResponse>(
          { error: "Não há espaço para guardar isso agora. Nada foi mudado.", reason: "storage_full" },
          507,
        );
      }
      throw error;
    }
  }

  const post = (path: string, action: (c: Context, body: Body) => Promise<object | void>) =>
    app.post(path, async (c) => {
      const body = await readJsonBody(c);
      if (!body) return c.json<AccessErrorResponse>({ error: "Pedido inválido.", reason: "invalid" }, 400);
      return answer(c, () => action(c, body));
    });

  function emailIn(body: Body): string {
    const email = normalizeEmail(body["email"]);
    if (!email) throw new AccessError(400, "invalid", "Digite um e-mail válido.");
    return email;
  }
  function idIn(body: Body): string {
    const id = body["id"];
    if (typeof id !== "string" || id.length === 0 || id.length > 100) throw new AccessError(400, "invalid", "Convite inválido.");
    return id;
  }

  /** O acesso já foi tirado e gravado; se as sessões não gravarem, elas seguem sem abrir nada. */
  const endSessions = (email: string) => auth.endSessions(email, { lostAccess: true }).catch(() => undefined);

  /* ---------- a própria situação ---------- */

  post("/api/access/request", (c) => access.requestAccess(me(c)));
  post("/api/access/cancel", (c) => access.cancelRequest(me(c)));
  post("/api/access/accept-operator", (c) => access.acceptOperator(me(c)));

  /* ---------- convites de member ---------- */

  app.get("/api/invites", (c) => answer(c, () => access.myInvites(me(c))));
  post("/api/invites", (c, body) => access.sendInvite(me(c), emailIn(body)));
  post("/api/invites/cancel", (c, body) => access.cancelMyInvite(me(c), idIn(body)));

  /* ---------- "Pessoas" ---------- */

  app.get("/api/people/summary", (c) => answer(c, () => access.summary(me(c))));
  app.get("/api/people/list", (c) =>
    answer(c, () => {
      const section = c.req.query("section") as PeopleSection;
      if (!PEOPLE_SECTIONS.includes(section)) throw new AccessError(400, "invalid", "Lista desconhecida.");
      const page = Number(c.req.query("page") ?? 1);
      return access.list(me(c), section, Number.isInteger(page) ? page : 1);
    }),
  );
  post("/api/people/approve", (c, body) => access.approve(me(c), emailIn(body)));
  post("/api/people/refuse", (c, body) => access.refuse(me(c), emailIn(body)));
  post("/api/people/release", (c, body) => access.release(me(c), emailIn(body)));
  post("/api/people/restore", (c, body) => access.restore(me(c), emailIn(body)));
  post("/api/people/remove", async (c, body) => {
    const email = emailIn(body);
    await access.remove(me(c), email);
    await endSessions(email);
  });
  post("/api/people/invite", (c, body) => access.inviteWithSeat(me(c), emailIn(body)));
  post("/api/people/invite-cancel", (c, body) => access.cancelInvite(me(c), idIn(body)));
  post("/api/people/settings", (c, body) => access.saveSettings(me(c), body));
  post("/api/people/resend", (c, body) => {
    const kind = body["kind"];
    if (kind === "invite") return access.resend(me(c), { kind, id: idIn(body) });
    if (kind === "approved" || kind === "promotion") return access.resend(me(c), { kind, email: emailIn(body) });
    throw new AccessError(400, "invalid", "Pedido inválido.");
  });

  post("/api/people/promote", (c, body) => access.promote(me(c), emailIn(body)));
  post("/api/people/promote-cancel", (c, body) => access.cancelPromotion(me(c), emailIn(body)));
  post("/api/people/revoke", async (c, body) => {
    const email = emailIn(body);
    const to = body["to"];
    if (to !== "member" && to !== "none") throw new AccessError(400, "invalid", "Escolha o que acontece com o acesso desta pessoa.");
    const { removed } = await access.revoke(me(c), email, to, body["queueOk"] === true);
    if (removed) await endSessions(email);
  });

  /* ---------- "não quero mais convites" ---------- */

  const badLink = (c: Context) =>
    optOutPage(c, 400, "Este link não vale", "Abra o link inteiro, como veio no e-mail de convite.");

  app.get("/api/invite-optout", (c) => {
    const token = c.req.query("t") ?? "";
    if (!access.isOptOutToken(token)) return badLink(c);
    return optOutPage(
      c,
      200,
      "Não receber mais convites do Busu?",
      "Você deixa de receber e-mails de convite. O código para entrar e o aviso de pedido aprovado continuam chegando.",
      token,
    );
  });

  app.post("/api/invite-optout", async (c) => {
    const form = await c.req.parseBody().catch(() => ({}) as Body);
    const token = (form as Body)["t"];
    try {
      if (typeof token !== "string" || !(await access.optOut(token))) return badLink(c);
    } catch (error) {
      if (!(error instanceof AccessError)) throw error;
      return optOutPage(c, 409, "Não deu certo", error.message);
    }
    return optOutPage(c, 200, "Pronto", "Você não vai mais receber e-mails de convite do Busu.");
  });
}
