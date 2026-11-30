/** A entrada por aprovação: fila, vagas, convites, recusa, remoção e operators. */

import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHash, KEY_FILE, loadAccessKey } from "../src/access/key.ts";
import { DELETED_MARK, MAX_HISTORY, MAX_QUEUE, parseState } from "../src/access/state.ts";
import { createFileDocStore } from "../src/auth/file-store.ts";
import { SESSIONS_DOC } from "../src/auth/service.ts";
import { createMemoryDocStore, type DocStore, StorageFullError } from "../src/auth/store.ts";
import { deleteAccount } from "../src/tools/delete-account.ts";
import { DAY, FIXED, KEY, setup, type TestBrowser, type World } from "./access-helpers.ts";

const A = "a@example.com";
const B = "b@example.com";
const C = "c@example.com";

const reasonOf = async (res: Response) => ({ status: res.status, reason: ((await res.json()) as { reason?: string }).reason });
const settings = (fixed: TestBrowser, next: object) => fixed.ok("/api/people/settings", next);

describe("entrada", () => {
  it("sem convite vai para a fila mesmo com vaga; aprovada, usa o app e recebe um e-mail", async () => {
    const w = setup();
    const a = await w.enter(A);
    expect(await a.status()).toEqual({ status: "pending", expiresAt: new Date(w.clock.t + 30 * DAY).toISOString() });
    expect(await reasonOf(await a.get("/api/account"))).toEqual({ status: 403, reason: "no_access" });
    const fixed = await w.enter(FIXED);
    await fixed.ok("/api/people/approve", { email: A });
    expect(await a.status()).toEqual({ status: "active", role: "member" });
    expect((await a.get("/api/account")).status).toBe(200);
    await w.flush();
    expect(w.notices.filter((n) => n.to === A).map((n) => n.subject)).toEqual(["Seu acesso ao Busu foi aprovado"]);
    expect(w.notices.at(-1)!.text).toContain("https://busu.example.com");
  });

  it("antes do código certo, quem é a pessoa não muda nada: respostas, cookies e limites iguais", async () => {
    const w = setup({ limits: { requestsPerNet: 10, codesPerHour: 30 } });
    const fixed = await w.enter(FIXED);
    await w.member("member@example.com", fixed);
    await w.enter("pending@example.com");
    await w.enter("refused@example.com");
    await fixed.ok("/api/people/refuse", { email: "refused@example.com" });
    await fixed.ok("/api/people/invite", { email: "invited@example.com" });
    await w.promoted("promoted@example.com", fixed);
    w.clock.t += DAY;
    const run = async (email: string) => {
      w.clock.t += DAY; // as janelas de todos os limites recomeçam
      const b = w.browser();
      const seen: unknown[] = [];
      for (let i = 0; i < 6; i++) {
        for (const res of [
          await b.post("/api/auth/request", { email }),
          await b.post("/api/auth/verify", { email, code: "abc" }),
          await b.get("/api/auth/me"),
        ]) {
          seen.push([res.status, await res.text(), [...res.headers].map(([n, v]) => [n, v.replace(/=[\w-]{43};/, "=X;")])]);
        }
        w.clock.t += 20_000;
      }
      return seen;
    };
    const unknown = await run("ninguem@example.com");
    for (const who of [FIXED, "promoted", "member", "pending", "refused", "invited"]) {
      const email = who.includes("@") ? who : `${who}@example.com`;
      const b = w.browser();
      const wrong = await b.post("/api/auth/verify", { email, code: "000000" });
      expect(wrong.status, email).toBe(400);
      expect(await run(email), email).toEqual(unknown);
    }
  });

  it("quem está na fila cancela (a sessão acaba) e volta sem ganhar nada; o pedido vence em 30 dias", async () => {
    const w = setup();
    const a = await w.enter(A);
    await a.ok("/api/access/cancel");
    expect((await w.saved()).people[A]).toBeUndefined();
    expect((await a.status())?.status).toBe("none");
    await a.ok("/api/access/request");
    expect((await a.status()).status).toBe("pending");
    w.clock.t += 30 * DAY - 1;
    expect((await a.status()).status).toBe("pending");
    w.clock.t += 1;
    expect((await a.status()).status).toBe("none"); // só volta se pedir
    expect((await a.get("/api/account")).status).toBe(403);
    await a.ok("/api/access/request");
    expect((await a.status()).status).toBe("pending");
  });

  it("fila cheia: resposta clara só depois do código, sem sessão, e ninguém sai; quem já está na fila entra", async () => {
    const w = setup();
    await w.access.init();
    for (let i = 0; i < MAX_QUEUE; i++) await w.access.admit(`p${i}@example.com`);
    const b = w.browser();
    const res = await b.login(A);
    expect(await reasonOf(res)).toEqual({ status: 409, reason: "queue_full" });
    expect(b.jar.has("busu_session")).toBe(false);
    expect(Object.keys((await w.saved()).people)).toHaveLength(MAX_QUEUE);
    expect((await (await w.enter("p0@example.com")).status()).status).toBe("pending");
    // convidado com vaga reservada não depende da fila
    const fixed = await w.enter(FIXED);
    await fixed.ok("/api/people/invite", { email: B });
    expect((await (await w.enter(B)).status()).status).toBe("active");
  });

  it("recusado vê a recusa ao entrar, sem e-mail e mesmo com convite; só volta se um operator liberar", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member(B, fixed);
    const a = await w.enter(A);
    await fixed.ok("/api/people/refuse", { email: A });
    expect((await a.status()).status).toBe("refused");
    await inviter.ok("/api/invites", { email: A });
    const again = await w.enter(A);
    expect((await again.status()).status).toBe("refused");
    await again.post("/api/access/request");
    expect((await again.status()).status).toBe("refused");
    expect((await again.post("/api/access/cancel")).status).toBe(409);
    await w.flush();
    expect(w.notices.filter((n) => n.to === A)).toEqual([]);
    await fixed.ok("/api/people/release", { email: A });
    expect((await again.status()).status).toBe("none");
    await again.ok("/api/access/request"); // e o convite, que ainda está no prazo, volta a servir
    expect((await again.status()).status).toBe("active");
  });

  it("quem já tinha conta e sessão vai para a fila, sem perder os dados", async () => {
    const store = createMemoryDocStore();
    const t = 1_700_000_000_000;
    const session = (email: string, createdAt: number, expiresAt = t + DAY) => ({ email, createdAt, lastUsedAt: createdAt, expiresAt });
    await store.write(SESSIONS_DOC, {
      version: 1,
      sessions: { x: session(B, t - 5), y: session(A, t - 9), z: session(FIXED, t - 1), w: session(C, t - 100, t - 1) },
    });
    await store.write("account-x", { email: A, rev: 3 });
    const w = setup({ store });
    await w.access.init();
    const saved = await w.saved();
    expect(Object.entries(saved.people).map(([email, p]) => [email, p.status])).toEqual([[A, "pending"], [B, "pending"]]);
    expect(store.docs.get("account-x")).toContain('"rev":3');
    // só na primeira vez: depois de um reinício, quem foi liberado não volta sozinho para a fila
    await (await w.enter(A)).ok("/api/access/cancel");
    const again = w.restart();
    await again.access.init();
    expect((await again.saved()).people[A]).toBeUndefined();
  });

  it("a aprovação chega à sessão que já existia, sem entrar de novo, e nada da conta é servido antes", async () => {
    const w = setup();
    const a = await w.enter(A);
    const put = { baseRev: 0, journeys: [], places: [], theme: "dark" };
    expect((await a.call("PUT", "/api/account", put)).status).toBe(403);
    expect([...(w.store as ReturnType<typeof createMemoryDocStore>).docs.keys()].some((k) => k.startsWith("account-"))).toBe(false);
    await (await w.enter(FIXED)).ok("/api/people/approve", { email: A });
    expect((await a.call("PUT", "/api/account", put)).status).toBe(200);
  });
});

describe("vagas", () => {
  it("30 entradas ao mesmo tempo pela última vaga: entra uma, as outras esperam, e nada passa do total", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member("m@example.com", fixed);
    await settings(fixed, { invitesPerMember: 20 });
    const emails = Array.from({ length: 30 }, (_, i) => `p${i}@example.com`);
    for (const email of emails.slice(0, 19)) await inviter.ok("/api/invites", { email });
    const second = await w.member("n@example.com", fixed);
    for (const email of emails.slice(19)) await second.ok("/api/invites", { email });
    await settings(fixed, { seats: 3 }); // dois em uso, uma livre
    const inside = await Promise.all(emails.map((email) => w.enter(email)));
    const statuses = await Promise.all(inside.map(async (b) => (await b.status()).status));
    expect(statuses.filter((s) => s === "active")).toHaveLength(1);
    const summary = await fixed.json("/api/people/summary");
    expect(summary).toMatchObject({ seats: 3, taken: 3, free: 0 });
    expect(summary.counts.queue).toBe(29);
  });

  it("30 aprovações ao mesmo tempo com uma vaga: só uma passa", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await settings(fixed, { seats: 1 });
    const emails = Array.from({ length: 30 }, (_, i) => `p${i}@example.com`);
    for (const email of emails) await w.access.admit(email);
    const results = await Promise.allSettled(emails.map((email) => w.access.approve(FIXED, email)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await fixed.json("/api/people/summary")).taken).toBe(1);
  });

  it("diminuir o total não tira ninguém; aprovar sem vaga diz para aumentar; operators não ocupam vaga", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const a = await w.member(A, fixed);
    await w.member(B, fixed);
    await w.promoted("promoted@example.com", fixed);
    await settings(fixed, { seats: 1 });
    expect(await fixed.json("/api/people/summary")).toMatchObject({ seats: 1, taken: 2, reserved: 0, free: 0 });
    expect((await a.status()).status).toBe("active");
    await w.enter(C);
    const res = await fixed.post("/api/people/approve", { email: C });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/Aumente o total/);
    for (const bad of [{ seats: -1 }, { seats: 1.5 }, { seats: "9" }, { seats: 501 }, { invitesPerMember: 21 }, { paused: 1 }]) {
      expect((await fixed.post("/api/people/settings", bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("convite de operator reserva a vaga até ser usado, cancelado ou vencer, e só existe com vaga livre", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await settings(fixed, { seats: 2 });
    const op = await w.promoted("promoted@example.com", fixed);
    await fixed.ok("/api/people/invite", { email: A });
    await op.ok("/api/people/invite", { email: B });
    expect(await reasonOf(await op.post("/api/people/invite", { email: C }))).toEqual({ status: 409, reason: "no_seat" });
    expect(await fixed.json("/api/people/summary")).toMatchObject({ taken: 0, reserved: 2, free: 0 });
    await w.enter(C);
    expect(await reasonOf(await fixed.post("/api/people/approve", { email: C }))).toEqual({ status: 409, reason: "no_seat" });
    // usado: a reserva vira a vaga, mesmo se o total caiu
    await settings(fixed, { seats: 1 });
    expect((await (await w.enter(A)).status()).status).toBe("active");
    expect(await fixed.json("/api/people/summary")).toMatchObject({ taken: 1, reserved: 1 });
    // cancelado
    const [invite] = await fixed.list("invites");
    await fixed.ok("/api/people/invite-cancel", { id: invite.id });
    expect((await fixed.json("/api/people/summary")).reserved).toBe(0);
    // vencido
    await settings(fixed, { seats: 5 });
    await fixed.ok("/api/people/invite", { email: "d@example.com" });
    w.clock.t += 14 * DAY;
    expect((await fixed.json("/api/people/summary")).reserved).toBe(0);
    expect((await (await w.enter("d@example.com")).status()).status).toBe("pending");
  });

  it("enquanto alguém espera vaga, a vaga livre é dos operators; a reservada entra; quem não tem convite não bloqueia", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member("m@example.com", fixed);
    await settings(fixed, { seats: 2 });
    await w.enter("semconvite@example.com"); // na fila, e não bloqueia:
    await inviter.ok("/api/invites", { email: A });
    expect((await (await w.enter(A)).status()).status).toBe("active");
    await inviter.ok("/api/invites", { email: B });
    const b = await w.enter(B);
    expect(await b.status()).toMatchObject({ status: "pending", invited: true, waitingSeat: true });
    await settings(fixed, { seats: 4 });
    // há vaga, mas ninguém sai da fila sozinho, e um novo convidado também espera
    expect((await (await w.enter(B)).status()).status).toBe("pending");
    await inviter.ok("/api/invites", { email: C });
    expect(await (await w.enter(C)).status()).toMatchObject({ status: "pending", waitingSeat: true });
    await fixed.ok("/api/people/invite", { email: "r@example.com" });
    expect((await (await w.enter("r@example.com")).status()).status).toBe("active");
    // a fila mostra primeiro os convidados, com quem convidou
    expect((await fixed.list("queue")).map((i) => [i.email, i.by, i.waiting])).toEqual([
      [B, "m@example.com", "seat"],
      [C, "m@example.com", "seat"],
      ["semconvite@example.com", undefined, undefined],
    ]);
    await fixed.ok("/api/people/approve", { email: B });
    expect((await b.status()).status).toBe("active");
  });

  it("quem está na fila sem convite e recebe um passa a valer por ele", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member(B, fixed);
    const a = await w.enter(A);
    expect(await reasonOf(await fixed.post("/api/people/invite", { email: A }))).toEqual({ status: 409, reason: "in_queue" });
    await inviter.ok("/api/invites", { email: A });
    expect((await a.status()).status).toBe("active");
    expect((await fixed.list("active")).find((i) => i.email === A).by).toBe(B);
  });

  it("pausar: member não convida, o convite já enviado leva à fila e o de operator continua valendo", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member(B, fixed);
    await inviter.ok("/api/invites", { email: A });
    await fixed.ok("/api/people/invite", { email: C });
    await settings(fixed, { paused: true });
    expect(await reasonOf(await inviter.post("/api/invites", { email: "d@example.com" }))).toEqual({ status: 409, reason: "paused" });
    expect(await (await w.enter(A)).status()).toMatchObject({ status: "pending", invited: true });
    expect((await (await w.enter(C)).status()).status).toBe("active");
    // a pausa não é falta de vaga: depois dela, os próximos convidados entram direto
    await settings(fixed, { paused: false });
    await inviter.ok("/api/invites", { email: "d@example.com" });
    expect((await (await w.enter("d@example.com")).status()).status).toBe("active");
  });
});

describe("convites de member", () => {
  async function world(): Promise<{ w: World; fixed: TestBrowser; m: TestBrowser }> {
    const w = setup();
    const fixed = await w.enter(FIXED);
    return { w, fixed, m: await w.member("m@example.com", fixed) };
  }

  it("3 por member, também em paralelo; em 14 dias os não usados voltam e o usado não", async () => {
    const { w, m } = await world();
    const sent = await Promise.all(Array.from({ length: 10 }, (_, i) => m.post("/api/invites", { email: `p${i}@example.com` })));
    expect(sent.filter((r) => r.status === 200).length).toBeGreaterThan(0);
    const mine = await m.json("/api/invites");
    expect(mine).toMatchObject({ left: 0, total: 3 });
    expect(mine.sent).toHaveLength(3);
    await w.enter(mine.sent[0].email);
    expect(await m.json("/api/invites")).toEqual(mine); // usar não muda nada para quem convidou
    w.clock.t += 14 * DAY - 1;
    expect((await m.json("/api/invites")).left).toBe(0);
    w.clock.t += 1;
    expect(await m.json("/api/invites")).toMatchObject({ left: 2, sent: [] });
  });

  it("cancelar tira a validade na hora, mas não devolve antes do prazo nem dribla os 3 envios em 14 dias", async () => {
    const { w, m } = await world();
    for (let i = 0; i < 3; i++) {
      await m.ok("/api/invites", { email: `p${i}@example.com` });
      const { sent } = await m.json("/api/invites");
      await m.ok("/api/invites/cancel", { id: sent[0].id });
    }
    expect(await reasonOf(await m.post("/api/invites", { email: A }))).toEqual({ status: 409, reason: "no_invites" });
    expect((await (await w.enter("p0@example.com")).status()).status).toBe("pending");
    w.clock.t += 14 * DAY;
    expect((await m.json("/api/invites")).left).toBe(3);
  });

  it("cancelar um convite usado responde como um não usado, e ele continua gasto", async () => {
    const { w, m } = await world();
    await m.ok("/api/invites", { email: A });
    await m.ok("/api/invites", { email: B });
    const a = await w.enter(A);
    const { sent } = await m.json("/api/invites");
    for (const { id } of sent) await m.ok("/api/invites/cancel", { id });
    const after = await m.json("/api/invites");
    expect(after.left).toBe(1);
    expect(after.sent.map((i: any) => i.cancelled)).toEqual([true, true]);
    expect((await a.status()).status).toBe("active");
    w.clock.t += 14 * DAY;
    expect((await m.json("/api/invites")).left).toBe(2);
  });

  it("o teto de envio segue o maior entre 3 e o número configurado", async () => {
    const { m, fixed } = await world();
    await settings(fixed, { invitesPerMember: 5 });
    for (let i = 0; i < 5; i++) await m.ok("/api/invites", { email: `p${i}@example.com` });
    expect((await m.post("/api/invites", { email: A })).status).toBe(409);
    await settings(fixed, { invitesPerMember: 1 });
    expect(await m.json("/api/invites")).toMatchObject({ left: 0, total: 1 });
  });

  it("resposta, consumo e lista iguais para qualquer convidado: com conta, na fila, recusado, removido, operator ou que não quer convites", async () => {
    const { w, fixed } = await world();
    const guest = (name: string) => `${name}@example.com`;
    await w.member(guest("active"), fixed);
    await w.enter(guest("pending"));
    await w.enter(guest("refused"));
    await fixed.ok("/api/people/refuse", { email: guest("refused") });
    await w.member(guest("removed"), fixed);
    await fixed.ok("/api/people/remove", { email: guest("removed") });
    await w.promoted(guest("promoted"), fixed);
    const first = await w.member(guest("first"), fixed);
    await first.ok("/api/invites", { email: guest("optout") });
    await w.flush();
    const link = /t=([0-9a-f]+)/.exec(w.notices.at(-1)!.text)![1]!;
    await w.access.optOut(link);

    const seen: string[] = [];
    const kinds = ["new", "active", "pending", "refused", "removed", "promoted", "optout"];
    for (const name of [...kinds, "operator"]) {
      const m = await w.member(`m-${name}@example.com`, fixed);
      const res = await m.post("/api/invites", { email: guest(name) });
      const mine = await m.json("/api/invites");
      for (const item of mine.sent) {
        expect(item.email).toBe(guest(name));
        item.id = "id";
        item.email = "x";
      }
      seen.push(JSON.stringify([res.status, await res.text(), [...res.headers], mine]));
    }
    expect(new Set(seen).size).toBe(1);
    await w.flush();
    // o e-mail só vai a quem pode usar o convite e aceita receber
    const invited = w.notices.filter((n) => n.subject === "Convite para o Busu" && n.text.startsWith("m-")).map((n) => n.to);
    expect(invited.sort()).toEqual([guest("new"), guest("pending")]);
    // e quem já tem acesso não muda
    expect((await (await w.enter(guest("active"))).status()).role).toBe("member");
  });

  it("vale só para o e-mail exato, não para o próprio e nem repetido; e-mail inválido dá 400", async () => {
    const { w, m } = await world();
    await m.ok("/api/invites", { email: " A+x@Example.com " });
    expect((await (await w.enter(A)).status()).status).toBe("pending");
    expect((await (await w.enter("a+x@example.com")).status()).status).toBe("active");
    expect((await reasonOf(await m.post("/api/invites", { email: "a+x@example.com" }))).reason).toBe("repeated");
    expect((await reasonOf(await m.post("/api/invites", { email: "M@example.com" }))).reason).toBe("self");
    for (const email of ["", "x", "<a@example.com>", null]) expect((await m.post("/api/invites", { email })).status).toBe(400);
    expect((await m.json("/api/invites")).left).toBe(2);
  });

  it("um member não cancela o convite de outro", async () => {
    const { w, m, fixed } = await world();
    await m.ok("/api/invites", { email: A });
    const { sent } = await m.json("/api/invites");
    const other = await w.member(B, fixed);
    for (const id of [sent[0].id, "__proto__", "toString"]) {
      expect((await other.post("/api/invites/cancel", { id })).status).toBe(404);
    }
  });

  it("sair da fila e voltar, ser removido e liberado, ou excluir a conta não dá convites novos", async () => {
    const { w, m, fixed } = await world();
    await m.ok("/api/invites", { email: A });
    await w.enter(A);
    w.clock.t += 14 * DAY; // agora está gasto de vez
    await m.ok("/api/invites", { email: B });
    expect((await m.json("/api/invites")).left).toBe(1);
    await fixed.ok("/api/people/remove", { email: "m@example.com" });
    await fixed.ok("/api/people/release", { email: "m@example.com" });
    let again = await w.enter("m@example.com");
    expect((await again.status()).status).toBe("pending");
    await again.ok("/api/access/cancel");
    again = await w.enter("m@example.com");
    await fixed.ok("/api/people/approve", { email: "m@example.com" });
    expect((await again.json("/api/invites")).left).toBe(1);
  });
});

describe("remoção", () => {
  it("encerra as sessões na hora, libera a vaga, cancela os convites dela e nada mais", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const inviter = await w.member("m@example.com", fixed);
    await inviter.ok("/api/invites", { email: A });
    const a = await w.enter(A);
    const phone = await w.enter(A);
    await a.call("PUT", "/api/account", { baseRev: 0, journeys: [], places: [], theme: "dark" });
    await a.ok("/api/invites", { email: B });
    const b = await w.enter(B);
    await a.ok("/api/invites", { email: C });
    await fixed.ok("/api/people/remove", { email: A });

    for (const device of [a, phone]) {
      expect(await reasonOf(await device.get("/api/account"))).toEqual({ status: 401, reason: "access_removed" });
      expect(await reasonOf(await device.get("/api/auth/me"))).toEqual({ status: 401, reason: "access_removed" });
    }
    expect((await fixed.json("/api/people/summary")).taken).toBe(2);
    expect((await b.status()).status).toBe("active"); // quem ela trouxe fica
    expect((await (await w.enter(C)).status()).status).toBe("pending"); // o convite pendente caiu
    expect((await inviter.json("/api/invites")).left).toBe(2); // e quem a chamou não recupera nada
    w.clock.t += 14 * DAY;
    expect((await inviter.json("/api/invites")).left).toBe(2);
    const back = await w.enter(A);
    expect((await back.status()).status).toBe("removed");
    expect((await back.get("/api/account")).status).toBe(403);

    // depois de um reinício, o aparelho ainda é reconhecido; com o acesso devolvido, só pede para entrar
    await w.flush();
    const again = w.restart();
    const token = a.jar.get("busu_session")!;
    const device = again.browser();
    device.jar.set("busu_session", token);
    expect((await reasonOf(await device.get("/api/auth/me"))).reason).toBe("access_removed");
    const boss = await again.enter(FIXED);
    await boss.ok("/api/people/restore", { email: A });
    expect((await reasonOf(await device.get("/api/auth/me"))).reason).toBeUndefined();
    const inside = await again.enter(A);
    expect(await inside.json("/api/account")).toMatchObject({ rev: 1, theme: "dark" });
  });

  it("devolver o acesso exige vaga; remover quem não é member, o fixo ou um operator é recusado", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const op = await w.promoted("promoted@example.com", fixed);
    await w.member(A, fixed);
    await w.enter(B);
    await op.ok("/api/people/remove", { email: A });
    await settings(fixed, { seats: 0 });
    expect((await reasonOf(await op.post("/api/people/restore", { email: A }))).reason).toBe("no_seat");
    for (const email of [FIXED, "promoted@example.com", B, A]) {
      for (const actor of [op, fixed]) {
        expect([403, 409], email).toContain((await actor.post("/api/people/remove", { email })).status);
      }
    }
    for (const action of ["refuse", "approve", "release", "restore"]) {
      expect((await op.post(`/api/people/${action}`, { email: FIXED })).status).toBe(409);
      expect((await op.post(`/api/people/${action}`, { email: "promoted@example.com" })).status).toBe(409);
    }
    expect((await fixed.status()).fixed).toBe(true);
  });
});

describe("operators", () => {
  it("só abrir não muda nada: aceita com POST; entra sem vaga e sem convite, e a vaga dela volta", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await settings(fixed, { seats: 1 });
    const a = await w.member(A, fixed);
    await fixed.ok("/api/people/promote", { email: A });
    expect(await a.status()).toMatchObject({ status: "active", role: "member", operatorInvite: {} });
    expect((await a.get("/api/people/summary")).status).toBe(403);
    expect((await a.get("/api/access/accept-operator")).status).toBe(404);
    expect((await a.status()).role).toBe("member");
    await a.ok("/api/access/accept-operator");
    expect(await a.status()).toEqual({ status: "active", role: "operator" });
    expect(await a.json("/api/people/summary")).toMatchObject({ taken: 0, free: 1, fixed: false });
    expect((await a.post("/api/access/accept-operator")).status).toBe(409);
    // de fora: não entra na fila, aceita e entra direto, mesmo sem vaga
    await settings(fixed, { seats: 0 });
    await fixed.ok("/api/people/promote", { email: B });
    const b = await w.enter(B);
    expect(await b.status()).toMatchObject({ status: "none", operatorInvite: {} });
    expect((await b.get("/api/account")).status).toBe(403);
    await b.ok("/api/access/accept-operator");
    expect((await b.get("/api/account")).status).toBe(200);
  });

  it("o convite é do e-mail, vence em 7 dias, pode ser cancelado, e não vale para recusado ou removido", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const other = await w.member(B, fixed);
    await fixed.ok("/api/people/promote", { email: A });
    expect((await other.post("/api/access/accept-operator")).status).toBe(409);
    const a = await w.enter(A);
    w.clock.t += 7 * DAY;
    expect((await a.post("/api/access/accept-operator")).status).toBe(409);
    await fixed.ok("/api/people/promote", { email: A });
    expect((await reasonOf(await fixed.post("/api/people/promote", { email: A }))).reason).toBe("repeated");
    await fixed.ok("/api/people/promote-cancel", { email: A });
    expect((await a.post("/api/access/accept-operator")).status).toBe(409);
    await a.ok("/api/access/request");
    await fixed.ok("/api/people/promote", { email: A });
    await fixed.ok("/api/people/refuse", { email: A });
    expect((await a.post("/api/access/accept-operator")).status).toBe(409);
    expect((await reasonOf(await fixed.post("/api/people/promote", { email: A }))).reason).toBe("barred");
    await fixed.ok("/api/people/remove", { email: B });
    expect((await reasonOf(await fixed.post("/api/people/promote", { email: B }))).reason).toBe("barred");
    await fixed.ok("/api/people/release", { email: B });
    await fixed.ok("/api/people/promote", { email: B });
    expect((await reasonOf(await fixed.post("/api/people/promote", { email: FIXED }))).reason).toBe("is_operator");
  });

  it("no máximo 10, contando o fixo e os convites", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    for (let i = 0; i < 9; i++) await fixed.ok("/api/people/promote", { email: `o${i}@example.com` });
    expect((await reasonOf(await fixed.post("/api/people/promote", { email: A }))).reason).toBe("too_many");
  });

  it("revogar com a tela aberta vale já no pedido seguinte e solta as vagas reservadas", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const op = await w.promoted(A, fixed);
    await op.ok("/api/people/invite", { email: C });
    await w.enter(B);
    expect((await op.get("/api/people/summary")).status).toBe(200);
    await fixed.ok("/api/people/revoke", { email: A, to: "member" });
    expect(await reasonOf(await op.post("/api/people/approve", { email: B }))).toEqual({ status: 403, reason: "forbidden" });
    expect((await op.get("/api/people/list?section=queue")).status).toBe(403);
    expect(await op.status()).toEqual({ status: "active", role: "member" });
    expect(await fixed.json("/api/people/summary")).toMatchObject({ taken: 1, reserved: 0 });
    expect((await (await w.enter(C)).status()).status).toBe("pending");
  });

  it("uma ação que estava na fila de mudanças quando o papel caiu é recusada", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await w.promoted(A, fixed);
    await w.access.admit(B);
    const results = await Promise.allSettled([
      w.access.revoke(FIXED, A, "none", false),
      w.access.approve(A, B), // a guarda já a tinha deixado passar
      w.access.saveSettings(A, { seats: 99 }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "rejected"]);
    expect((await w.saved()).people[B]!.status).toBe("pending");
  });

  it("revogar para member sem vaga: avisa antes, e só com a confirmação vai para a fila; ou perde todo o acesso", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const op = await w.promoted(A, fixed);
    const other = await w.promoted(B, fixed);
    await settings(fixed, { seats: 0 });
    expect((await reasonOf(await fixed.post("/api/people/revoke", { email: A, to: "member" }))).reason).toBe("no_seat");
    expect((await op.status()).role).toBe("operator");
    await fixed.ok("/api/people/revoke", { email: A, to: "member", queueOk: true });
    expect(await op.status()).toMatchObject({ status: "pending", waitingSeat: true });
    expect((await op.get("/api/account")).status).toBe(403);
    await fixed.ok("/api/people/revoke", { email: B, to: "none" });
    expect((await reasonOf(await other.get("/api/people/summary"))).reason).toBe("access_removed");
    expect((await fixed.post("/api/people/revoke", { email: FIXED, to: "none" })).status).toBe(409);
    expect((await fixed.post("/api/people/revoke", { email: A, to: "tudo" })).status).toBe(400);
  });

  it("se OPERATOR_EMAIL muda, o anterior perde o papel e as reservas, salvo se promovido; o novo não ocupa vaga", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await w.member(A, fixed);
    await w.promoted(B, fixed);
    await fixed.ok("/api/people/invite", { email: C });
    const next = w.restart({ fixed: A });
    await next.access.init();
    expect(await next.access.standing(FIXED)).toBeNull();
    expect(await next.access.standing(A)).toBe("fixed");
    expect(await next.access.standing(B)).toBe("operator");
    expect(await next.access.summary(A)).toMatchObject({ taken: 0, reserved: 0, fixed: true });
    expect((await (await next.enter(FIXED)).status()).status).toBe("pending");
    const third = next.restart({ fixed: B });
    expect(await third.access.standing(B)).toBe("fixed");
    const fourth = third.restart({ fixed: FIXED });
    expect(await fourth.access.standing(B)).toBe("operator"); // tinha sido promovido
    expect(await fourth.access.standing(A)).toBeNull();
    expect(await fourth.access.standing(FIXED)).toBe("fixed");
  });

  it("histórico: quem fez o quê e quando, por 180 dias, com teto, sem rota que apague", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const a = await w.member(A, fixed);
    await a.ok("/api/invites", { email: B });
    await a.ok("/api/invites/cancel", { id: (await a.json("/api/invites")).sent[0].id });
    await settings(fixed, { seats: 25, paused: true });
    await settings(fixed, { paused: false });
    await w.enter(C);
    await fixed.ok("/api/people/refuse", { email: C });
    await fixed.ok("/api/people/release", { email: C });
    await fixed.ok("/api/people/remove", { email: A });
    await fixed.ok("/api/people/restore", { email: A });
    await fixed.ok("/api/people/promote", { email: A });
    await (await w.enter(A)).ok("/api/access/accept-operator");
    await fixed.ok("/api/people/revoke", { email: A, to: "none" });
    const items = await fixed.list("history");
    expect(items.map((i) => i.action)).toEqual(
      ["approve", "invite", "invite_cancel", "settings", "pause", "resume", "refuse", "release", "remove", "restore", "promote", "accept_operator", "revoke"].reverse(),
    );
    expect(items.at(-1)).toEqual({ at: new Date(w.clock.t).toISOString(), by: FIXED, action: "approve", email: A });
    expect(items.find((i) => i.action === "settings").detail).toBe("total de vagas: de 20 para 25");
    w.clock.t += 180 * DAY - 1;
    const boss = await w.enter(FIXED);
    expect(await boss.list("history")).toHaveLength(13);
    w.clock.t += 1;
    expect(await boss.list("history")).toHaveLength(0);
    for (let i = 0; i < 3; i++) await settings(boss, { paused: i % 2 === 0 });
    const state = await w.saved();
    state.history = Array.from({ length: MAX_HISTORY }, () => state.history[0]!);
    await w.store.write("access", state);
    const full = w.restart();
    await full.access.saveSettings(FIXED, { seats: 7 });
    const after = await full.saved();
    expect(after.history).toHaveLength(MAX_HISTORY);
    expect(after.history.at(-1)!.action).toBe("settings");
  });

  it("listas em páginas de 20", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    for (let i = 0; i < 45; i++) await w.access.admit(`p${i}@example.com`);
    const last = await fixed.json("/api/people/list?section=queue&page=3");
    expect(last).toMatchObject({ page: 3, pages: 3, total: 45 });
    expect(last.items).toHaveLength(5);
    expect((await fixed.json("/api/people/list?section=queue&page=99")).page).toBe(3);
    expect((await fixed.get("/api/people/list?section=outra")).status).toBe(400);
  });
});

describe("disco: reinício, queda no meio, arquivo estragado e teto", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });
  const tempDir = async () => (dir = await mkdtemp(join(tmpdir(), "busu-acesso-")));

  it("tudo sobrevive a um reinício", async () => {
    const store = createFileDocStore(await tempDir());
    const w = setup({ store });
    const fixed = await w.enter(FIXED);
    const a = await w.member(A, fixed);
    await a.ok("/api/invites", { email: B });
    await fixed.ok("/api/people/invite", { email: C });
    await settings(fixed, { seats: 2 });
    // sem esperar nada além das respostas: o que foi respondido já está no disco
    const next = w.restart({ store: createFileDocStore(dir) });
    const boss = await next.enter(FIXED);
    expect(await boss.json("/api/people/summary")).toMatchObject({ seats: 2, taken: 1, reserved: 1, free: 0 });
    expect(await (await next.enter(B)).status()).toMatchObject({ status: "pending", waitingSeat: true });
    expect((await (await next.enter(C)).status()).status).toBe("active");
    expect((await (await next.enter(A)).json("/api/invites")).left).toBe(2);
  });

  it("queda no meio da gravação: quem não teve resposta não ocupou vaga, em memória nem no disco", async () => {
    const inner = createMemoryDocStore();
    const broken = { on: false };
    const store: DocStore = {
      ...inner,
      write: async (name, value) => {
        if (broken.on && name === "access") throw new Error("o disco falhou");
        await inner.write(name, value);
      },
    };
    const w = setup({ store });
    const fixed = await w.enter(FIXED);
    await settings(fixed, { seats: 1 });
    await w.access.admit(A);
    await w.access.admit(B);
    broken.on = true;
    expect((await fixed.post("/api/people/approve", { email: A })).status).toBe(500);
    expect((await w.access.info(A)).status).toBe("pending");
    broken.on = false;
    expect((await w.restart().access.info(A)).status).toBe("pending");
    await fixed.ok("/api/people/approve", { email: B }); // a vaga continua livre
  });

  it("a resposta só sai depois da gravação, e uma mudança espera a anterior", async () => {
    const inner = createMemoryDocStore();
    let release = () => {};
    let gate: Promise<void> | null = null;
    const store: DocStore = {
      ...inner,
      write: async (name, value) => {
        if (gate && name === "access") await gate;
        await inner.write(name, value);
      },
    };
    const w = setup({ store });
    await w.access.init();
    await w.access.admit(A);
    await w.access.admit(B);
    await w.access.saveSettings(FIXED, { seats: 1 });
    await w.flush();
    gate = new Promise((resolve) => (release = resolve));
    let done = 0;
    const first = w.access.approve(FIXED, A).then(() => void (done += 1));
    const second = w.access.approve(FIXED, B).catch(() => void (done += 10));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(0);
    expect((await w.access.info(A)).status).toBe("pending");
    release();
    await Promise.all([first, second]);
    expect(done).toBe(11);
    expect((await w.saved()).people[A]!.status).toBe("active");
  });

  it("arquivo de acessos ou de sessões estragado: lança, e o arquivo fica como estava", async () => {
    await tempDir();
    for (const [name, text] of [
      ["access.json", '{"version":1,"people":{'],
      ["access.json", "{}"],
      ["access.json", ""],
      ["sessions.json", '{"sessions":'],
      ["sessions.json", "{}"],
    ] as const) {
      await writeFile(join(dir, name), text);
      const w = setup({ store: createFileDocStore(dir) });
      await expect(w.access.init(), `${name}: ${text}`).rejects.toThrow(/estragado|fora do formato/);
      await expect(w.access.admit(A)).rejects.toThrow();
      await expect(w.access.standing(FIXED)).rejects.toThrow();
      expect(await readFile(join(dir, name), "utf8")).toBe(text);
      await rm(join(dir, name));
      await rm(join(dir, "access.json"), { force: true });
    }
    const good = setup();
    await good.access.init();
    const state = await good.saved();
    expect(() => parseState({ ...state, people: { [A]: { status: "active", since: 1, spent: 0 } } })).toThrow();
    expect(() => parseState({ ...state, people: { [A]: { status: "vip", since: 1, spent: 0 } } })).toThrow();
  });

  it("a chave nasce uma vez, com permissão restrita; outra chave não é aceita se há registros sob ela", async () => {
    await tempDir();
    const key = await loadAccessKey(dir);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await loadAccessKey(dir)).toBe(key);
    if (process.platform !== "win32") expect((await stat(join(dir, KEY_FILE))).mode & 0o777).toBe(0o600);
    expect(await loadAccessKey(dir, "x".repeat(40))).toBe("x".repeat(40));
    await writeFile(join(dir, KEY_FILE), "");
    await expect(loadAccessKey(dir)).rejects.toThrow(/estragada/);

    const w = setup();
    const a = await w.member(A);
    await w.restart({ key: "z".repeat(32) }).access.init(); // nada sob HMAC ainda: a troca é aceita
    await w.restart().access.init();
    await a.ok("/api/invites", { email: B });
    await w.flush();
    await expect(w.restart({ key: "z".repeat(32) }).access.init()).rejects.toThrow(/chave/);
  });

  it("no teto do disco: pedido e convite novos dão 507; remover, recusar, revogar, cancelar, pausar e sair funcionam", async () => {
    const inner = createMemoryDocStore();
    const full = { on: false };
    const store: DocStore = {
      ...inner,
      write: async (name, value, options) => {
        if (full.on && !options?.force && name !== SESSIONS_DOC) throw new StorageFullError();
        await inner.write(name, value);
      },
    };
    const w = setup({ store });
    const fixed = await w.enter(FIXED);
    const a = await w.member(A, fixed);
    const op = await w.promoted("promoted@example.com", fixed);
    await a.ok("/api/invites", { email: "x@example.com" });
    await w.enter(B);
    const c = await w.enter(C);
    await w.flush();
    full.on = true;
    const late = w.browser();
    expect(await reasonOf(await late.login("late@example.com"))).toEqual({ status: 507, reason: "storage_full" });
    expect(late.jar.has("busu_session")).toBe(false);
    expect((await a.post("/api/invites", { email: "y@example.com" })).status).toBe(507);
    expect((await fixed.post("/api/people/approve", { email: B })).status).toBe(507);
    await a.ok("/api/invites/cancel", { id: (await a.json("/api/invites")).sent[0].id });
    await fixed.ok("/api/people/refuse", { email: B });
    await c.ok("/api/access/cancel");
    await fixed.ok("/api/people/settings", { paused: true });
    await fixed.ok("/api/people/remove", { email: A });
    expect((await a.get("/api/account")).status).toBe(401);
    await fixed.ok("/api/people/revoke", { email: "promoted@example.com", to: "none" });
    expect((await op.get("/api/people/summary")).status).toBe(401);
    await fixed.ok("/api/auth/logout-all");
    expect((await fixed.get("/api/auth/me")).status).toBe(401);
  });

  it("no disco, `force` passa do teto e o resto não", async () => {
    const store = createFileDocStore(await tempDir(), { maxBytes: 8192, log: () => undefined });
    await store.write("access", { pad: "x".repeat(5000) });
    await expect(store.write("account-1", { pad: "x" })).rejects.toThrow(StorageFullError);
    await store.write("access", { pad: "x".repeat(9000) }, { force: true });
    expect(await store.readStrict("access")).toEqual({ pad: "x".repeat(9000) });
    expect(await store.readStrict("nada")).toBeUndefined();
  });
});

describe("exclusão da conta", () => {
  let dir = "";
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("apaga tudo o que leva ao e-mail; sob HMAC ficam o contador e a recusa, por 1 ano", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-excluir-"));
    const w = setup({ store: createFileDocStore(dir) });
    const fixed = await w.enter(FIXED);
    const friend = await w.member("friend@example.com", fixed);
    await friend.ok("/api/invites", { email: A });
    const a = await w.enter(A);
    await a.call("PUT", "/api/account", { baseRev: 0, journeys: [], places: [], theme: "dark" });
    await a.ok("/api/invites", { email: B });
    await w.enter(B);
    await a.ok("/api/invites", { email: C });
    const second = await w.member("second@example.com", fixed);
    await second.ok("/api/invites", { email: A });
    await w.flush();
    const token = /t=([0-9a-f]+)/.exec(w.notices.find((n) => n.to === A)!.text)![1]!;
    await w.access.optOut(token);
    await fixed.ok("/api/people/promote", { email: A });
    await fixed.ok("/api/people/remove", { email: A });
    await w.enter(A);
    await w.flush();

    await expect(deleteAccount(dir, A, { accessKey: "outra".repeat(8), now: w.clock.t })).rejects.toThrow(/chave/);
    expect(await readFile(join(dir, "access.json"), "utf8")).toContain(A);
    const done = await deleteAccount(dir, " A@Example.com ", { accessKey: KEY, now: w.clock.t });
    expect(done).toMatchObject({ files: 1, access: true });
    expect(done.sessions).toBeGreaterThan(0);
    for (const file of ["access.json", "sessions.json"]) {
      expect(await readFile(join(dir, file), "utf8"), file).not.toContain(`"${A}"`);
    }
    expect(await deleteAccount(dir, A, { accessKey: KEY, now: w.clock.t })).toEqual({ files: 0, sessions: 0, access: false });

    const next = w.restart({ store: createFileDocStore(dir) });
    await next.access.init();
    const state = await next.saved();
    const key = createHash(KEY)("account", A);
    expect(state.retained).toEqual({ [key]: { spent: 2, barred: "removed", until: w.clock.t + 365 * DAY } });
    expect(state.optOut).toEqual({});
    expect(state.people[B]!.invitedBy).toBe(DELETED_MARK);
    expect(state.history.some((h) => h.target === DELETED_MARK)).toBe(true);
    // quem convidou não recupera o convite antes da hora, e o endereço some da lista dele
    const other = await next.enter("second@example.com");
    expect(await other.json("/api/invites")).toMatchObject({ left: 2, sent: [] });

    // a exclusão não dribla a remoção, nem dá convites novos
    const boss = await next.enter(FIXED);
    expect((await reasonOf(await boss.post("/api/people/invite", { email: A }))).reason).toBe("barred");
    expect((await reasonOf(await boss.post("/api/people/promote", { email: A }))).reason).toBe("barred");
    const back = await next.enter(A);
    expect((await back.status()).status).toBe("removed");
    await boss.ok("/api/people/restore", { email: A });
    const inside = await next.enter(A);
    expect((await inside.json("/api/invites")).left).toBe(1);
  });

  it("um operator libera um e-mail que só existe sob HMAC; passado 1 ano, o registro some", async () => {
    dir = await mkdtemp(join(tmpdir(), "busu-excluir-"));
    const w = setup({ store: createFileDocStore(dir) });
    const fixed = await w.enter(FIXED);
    for (const email of [A, B]) {
      await w.enter(email);
      await fixed.ok("/api/people/refuse", { email });
    }
    await w.flush();
    for (const email of [A, B]) await deleteAccount(dir, email, { accessKey: KEY, now: w.clock.t });
    const next = w.restart({ store: createFileDocStore(dir) });
    const boss = await next.enter(FIXED);
    await boss.ok("/api/people/release", { email: A });
    expect((await (await next.enter(A)).status()).status).toBe("pending");
    w.clock.t += 365 * DAY - 1;
    expect(Object.keys((await next.saved()).retained)).toHaveLength(1);
    w.clock.t += 1;
    expect((await (await next.enter(B)).status()).status).toBe("pending");
  });
});
