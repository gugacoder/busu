/** Os avisos e convites por e-mail, "não quero convites", a reserva de códigos dos operators e as sessões. */

import { describe, expect, it } from "vitest";
import { DEV_LOGIN_COOKIE } from "../src/auth/route.ts";
import { createAuthService, MAX_SESSIONS_PER_ACCOUNT, SESSIONS_DOC } from "../src/auth/service.ts";
import { createMemoryDocStore, type DocStore } from "../src/auth/store.ts";
import { DAY, FIXED, HOUR, MIN, PUBLIC_URL, setup, type TestBrowser, type World } from "./access-helpers.ts";
import { cookiesOf } from "./helpers.ts";

const A = "a@example.com";
const B = "b@example.com";
const tokenIn = (text: string) => /invite-optout\?t=([0-9a-f]+)/.exec(text)![1]!;
const invitesTo = (w: World, email: string) => w.notices.filter((n) => n.to === email && n.subject === "Convite para o Busu");

describe("avisos por e-mail", () => {
  it("textos fixos, com o link de PUBLIC_URL mesmo com outro Host, e o jeito de não receber mais convites", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const m = await w.member("m@example.com", fixed);
    await m.call("POST", "/api/invites", { email: A }, { host: "malvado.example.com", origin: "http://malvado.example.com" });
    await fixed.ok("/api/people/invite", { email: B });
    await fixed.ok("/api/people/promote", { email: "c@example.com" });
    await w.flush();
    const [member] = invitesTo(w, A);
    expect(member!.text).toContain("m@example.com convidou você");
    expect(member!.text).toContain("Você entra direto enquanto houver vaga. O convite vale até 28/11/2023.");
    const [reserved] = invitesTo(w, B);
    expect(reserved!.text).toContain(`${FIXED} convidou você`);
    expect(reserved!.text).toContain("Sua vaga está reservada até 28/11/2023.");
    const promotion = w.notices.find((n) => n.to === "c@example.com")!;
    expect(promotion.subject).toBe("Convite para ser operator do Busu");
    for (const { text } of [member!, reserved!, promotion]) {
      expect(text).toContain(`${PUBLIC_URL}/api/invite-optout?t=`);
      expect(text).not.toContain("malvado");
      expect(text).not.toMatch(/\d{6}\b(?!\d)(?=\s)/);
    }
    expect(w.logs.join("\n")).not.toContain("@example.com");
  });

  it("falha no envio não desfaz nada; em Pessoas aparece a falha e Reenviar; o member não vê diferença", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const m = await w.member("m@example.com", fixed);
    await w.flush();
    w.mail.failing = true;
    await w.enter(A);
    await fixed.ok("/api/people/approve", { email: A });
    await m.ok("/api/invites", { email: B });
    const before = await m.json("/api/invites");
    await w.flush();
    expect(await m.json("/api/invites")).toEqual(before);
    expect((await fixed.list("active")).find((i) => i.email === A).mail).toBe("failed");
    const [invite] = await fixed.list("invites");
    expect(invite).toMatchObject({ email: B, by: "m@example.com", mail: "failed" });
    expect(w.logs.join("\n")).toMatch(/falhou para b\*\*\*@example.com/);
    expect(w.logs.join("\n")).not.toMatch(/\b[ab]@example/);

    w.mail.failing = false;
    await fixed.ok("/api/people/resend", { kind: "approved", email: A });
    await fixed.ok("/api/people/resend", { kind: "invite", id: invite.id });
    await w.flush();
    expect((await fixed.list("active")).find((i) => i.email === A).mail).toBe("sent");
    expect((await fixed.list("invites"))[0].mail).toBe("sent");
    expect((await fixed.post("/api/people/resend", { kind: "invite", id: invite.id })).status).toBe(409);
    expect((await fixed.post("/api/people/resend", { kind: "outro" })).status).toBe(400);
  });

  it("um envio interrompido por um reinício aparece como falha", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await fixed.ok("/api/people/invite", { email: A });
    await w.flush();
    const state = await w.saved();
    Object.values(state.invites)[0]!.mail = "sending";
    await w.store.write("access", state);
    const next = w.restart();
    expect((await (await next.enter(FIXED)).list("invites"))[0].mail).toBe("failed");
  });

  it("no máximo 2 convites por caixa a cada 30 dias (com +tag e pontos do Gmail), mesmo com reinício e reenvio", async () => {
    let w = setup();
    const fixed = await w.enter(FIXED);
    const senders: TestBrowser[] = [];
    for (let i = 0; i < 4; i++) senders.push(await w.member(`m${i}@example.com`, fixed));
    await senders[0]!.ok("/api/invites", { email: "vi.tima@gmail.com" });
    await w.flush();
    const tokens = senders.map((s) => s.jar.get("busu_session")!);
    w = w.restart();
    const again = tokens.map((token) => {
      const b = w.browser();
      b.jar.set("busu_session", token);
      return b;
    });
    await again[1]!.ok("/api/invites", { email: "vitima+x@googlemail.com" });
    await again[2]!.ok("/api/invites", { email: "vitima@gmail.com" });
    await w.flush();
    expect(w.notices.filter((n) => n.subject === "Convite para o Busu")).toHaveLength(1); // mais 1 antes do reinício
    const boss = await w.enter(FIXED);
    const blocked = (await boss.list("invites")).find((i) => i.email === "vitima@gmail.com");
    expect(blocked.mail).toBe("limited");
    expect((await boss.post("/api/people/resend", { kind: "invite", id: blocked.id })).status).toBe(429);
    expect((await w.saved()).inviteMails).not.toEqual({});
    expect(JSON.stringify((await w.saved()).inviteMails)).not.toContain("@");
    w.clock.t += 30 * DAY;
    await (await w.enter("m3@example.com")).ok("/api/invites", { email: "vitima@gmail.com" });
    await w.flush();
    expect(w.notices.filter((n) => n.subject === "Convite para o Busu")).toHaveLength(2);
  });

  it("teto diário de avisos e convites, separado do dos códigos e guardado em disco", async () => {
    const w = setup({ noticesPerDay: 2, limits: { codesPerDay: 20 } });
    const fixed = await w.enter(FIXED);
    for (const name of ["x", "y", "z"]) await fixed.ok("/api/people/invite", { email: `${name}@example.com` });
    await w.flush();
    expect(w.notices).toHaveLength(2);
    expect((await fixed.list("invites")).find((i) => i.email === "z@example.com").mail).toBe("limited");
    const next = w.restart();
    const boss = await next.enter(FIXED); // os códigos continuam saindo
    await boss.ok("/api/people/invite", { email: "w@example.com" });
    await next.flush();
    expect(next.notices).toHaveLength(0);
    w.clock.t += DAY;
    const z = (await (await next.enter(FIXED)).list("invites")).find((i) => i.email === "z@example.com");
    await next.access.resend(FIXED, { kind: "invite", id: z.id });
    await next.flush();
    expect(next.notices).toHaveLength(1);
  });

  it("aviso aos operators: um por hora para cada um, só com pedido novo, com o total e sem e-mails", async () => {
    const w = setup();
    const fixed = await w.enter(FIXED);
    const op = await w.promoted("promoted@example.com", fixed);
    await w.flush();
    const alerts = (to: string) => w.notices.filter((n) => n.to === to && n.subject === "Novo pedido de acesso ao Busu");
    for (let i = 0; i < 5; i++) await w.enter(`p${i}@example.com`);
    await w.flush();
    expect(alerts(FIXED)).toHaveLength(1);
    expect(alerts("promoted@example.com")).toHaveLength(1);
    w.clock.t += HOUR - 1;
    await w.access.tick();
    expect(alerts(FIXED)).toHaveLength(1);
    // a hora passa e havia pedidos depois do primeiro aviso: um só, com o total, mesmo depois de um reinício
    w.clock.t += 1;
    await w.access.tick();
    await w.access.tick();
    await w.flush();
    expect(alerts(FIXED)).toHaveLength(2);
    expect(alerts(FIXED)[1]!.text).toContain("Total esperando: 5.");
    expect(alerts(FIXED)[1]!.text).not.toMatch(/p\d@/);
    // sem pedido novo, nada
    w.clock.t += 5 * HOUR;
    await w.access.tick();
    const next = w.restart();
    await next.access.tick();
    await next.flush();
    expect(next.notices).toHaveLength(0);
    await w.flush();
    expect(alerts(FIXED)).toHaveLength(2);
    // operator revogado não é mais avisado
    await fixed.ok("/api/people/revoke", { email: "promoted@example.com", to: "member" });
    const count = alerts("promoted@example.com").length;
    await w.enter("novo@example.com");
    await w.flush();
    expect(alerts("promoted@example.com")).toHaveLength(count);
    expect((await fixed.json("/api/people/summary")).counts.queue).toBe(6);
    expect((await op.get("/api/people/summary")).status).toBe(403);
  });
});

describe("não quero mais convites", () => {
  async function invited() {
    const w = setup();
    const fixed = await w.enter(FIXED);
    await fixed.ok("/api/people/invite", { email: A });
    await w.flush();
    return { w, fixed, token: tokenIn(invitesTo(w, A)[0]!.text) };
  }
  const form = (b: TestBrowser, token: string, headers: Record<string, string> = {}) =>
    b.call("POST", "/api/invite-optout", `t=${token}`, { "content-type": "application/x-www-form-urlencoded", ...headers });

  it("abrir por GET (ou HEAD) não muda nada e não mostra de quem é; o POST da página muda", async () => {
    const { w, token } = await invited();
    const b = w.browser();
    for (const method of ["GET", "HEAD", "GET"]) {
      const res = await b.call(method, `/api/invite-optout?t=${token}`);
      expect(res.status).toBe(200);
      const html = await res.text();
      if (method === "GET") expect(html).toContain('<form method="post" action="/api/invite-optout">');
      expect(html).not.toContain(A);
      expect(html).not.toContain("<script");
      expect(res.headers.get("referrer-policy")).toBe("same-origin"); // com "no-referrer", o POST iria com Origin: null
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    }
    expect((await w.saved()).optOut).toEqual({});
    // sem exceção na proteção CSRF: outro site (ou sem Origin) não consegue
    expect((await form(b, token, { origin: "https://outro.example.com" })).status).toBe(403);
    expect((await form(b, token, { origin: "null" })).status).toBe(403);
    expect((await w.saved()).optOut).toEqual({});
    const done = await form(b, token);
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("não vai mais receber");
    expect(Object.keys((await w.saved()).optOut)).toHaveLength(1);
    expect(JSON.stringify((await w.saved()).optOut)).not.toContain("@");
    // o link não dá acesso a nada
    b.jar.set("busu_session", token);
    expect((await b.get("/api/auth/me")).status).toBe(401);
  });

  it("bloqueia convites (também o de operator e para outra forma da caixa), mas não o código nem o aviso de aprovação", async () => {
    const { w, fixed, token } = await invited();
    expect((await form(w.browser(), token)).status).toBe(200);
    const count = w.notices.length;
    const m = await w.member("m@example.com", fixed);
    await m.ok("/api/invites", { email: "a+x@example.com" });
    await fixed.ok("/api/people/promote", { email: A });
    await w.flush();
    expect(w.notices.slice(count).map((n) => n.to)).not.toContain(A);
    expect((await fixed.list("invites")).find((i) => i.email === "a+x@example.com").mail).toBe("optout");
    expect((await fixed.list("operators")).find((i) => i.email === A).mail).toBe("optout");
    expect((await fixed.post("/api/people/resend", { kind: "promotion", email: A })).status).toBe(409);
    expect((await (await w.enter("a+x@example.com")).status()).status).toBe("active"); // o convite vale
    await w.enter("a+y@example.com");
    await fixed.ok("/api/people/approve", { email: "a+y@example.com" });
    await w.flush();
    expect(w.notices.at(-1)).toMatchObject({ to: "a+y@example.com", subject: "Seu acesso ao Busu foi aprovado" });
  });

  it("link alterado não vale", async () => {
    const { w, token } = await invited();
    const flipped = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
    for (const bad of ["", "x", flipped, `0${token.slice(1)}x`, token.slice(0, 32), `${token}0`]) {
      expect((await w.browser().get(`/api/invite-optout?t=${bad}`)).status, bad).toBe(400);
      expect((await form(w.browser(), bad)).status, bad).toBe(400);
    }
    expect((await w.saved()).optOut).toEqual({});
  });
});

describe("reserva de códigos dos operators", () => {
  /** Uma resposta como o navegador a vê, com o valor do cookie trocado por "novo" ou "o mesmo". */
  async function seen(b: TestBrowser, email: string) {
    const before = b.jar.get(DEV_LOGIN_COOKIE);
    const res = await b.post("/api/auth/request", { email });
    const value = cookiesOf(res)[0]!.split("=")[1];
    const mark = value === before ? "o mesmo" : "novo";
    return [res.status, await res.text(), [...res.headers].map(([n, v]) => [n, v.replace(/=[\w-]{43};/, `=${mark};`)])];
  }
  const CASES = {
    "total esgotado (503)": async (w: World) => {
      for (let i = 0; i < 30; i++) await w.browser().post("/api/auth/request", { email: `t${i}@example.com` });
    },
    "caixa esgotada (429)": async (w: World) => {
      for (const email of [FIXED, A]) for (let i = 0; i < 10; i++) await w.browser().post("/api/auth/request", { email });
    },
  };

  for (const [name, exhaust] of Object.entries(CASES)) {
    it(`${name}: o operator recebe um código que entra; as respostas são idênticas às de qualquer pessoa`, async () => {
      const w = setup({ limits: { codesPerHour: 30 } });
      await w.access.init();
      await exhaust(w);
      const before = w.codes.length;
      const run = async (email: string, b = w.browser()) => {
        const all = [];
        for (let i = 0; i < 4; i++) all.push(await seen(b, email));
        all.push((await b.post("/api/auth/verify", { email, code: "000000" })).status);
        all.push(await seen(b, email));
        return { b, all };
      };
      const anyone = await run(A);
      const operator = await run(FIXED);
      expect(operator.all).toEqual(anyone.all);
      expect([429, 503]).toContain((operator.all[0] as [number])[0]);
      expect(JSON.stringify(operator.all[0])).toContain("=novo;");
      expect(JSON.stringify(operator.all[1])).toContain("=o mesmo;");
      // um só código, mesmo com 5 pedidos no mesmo navegador
      expect(w.codes.slice(before).map((c) => c.email)).toEqual([FIXED]);
      const entered = await operator.b.post("/api/auth/verify", { email: FIXED, code: w.codes.at(-1)!.code });
      expect(entered.status).toBe(200);
      expect((await operator.b.get("/api/people/summary")).status).toBe(200);
      // e o código não vale em outro navegador
      w.clock.t += 2 * MIN;
      const other = w.browser();
      await seen(other, FIXED);
      const thief = w.browser();
      await seen(thief, A);
      expect((await thief.post("/api/auth/verify", { email: FIXED, code: w.codes.at(-1)!.code })).status).toBe(400);
    });
  }

  it("cota da rede e o limite de pedidos esgotados: o operator dali também entra, e um promovido também", async () => {
    const w = setup({ limits: { requestsPerNet: 10 } });
    await w.promoted("promoted@example.com");
    const shared = "203.0.113.9";
    for (let i = 0; i < 12; i++) await w.browser(shared).post("/api/auth/request", { email: `n${i}@example.com` });
    const b = w.browser(shared);
    expect((await b.post("/api/auth/request", { email: "promoted@example.com" })).status).toBe(429);
    expect((await b.post("/api/auth/verify", { email: "promoted@example.com", code: w.codes.at(-1)!.code })).status).toBe(200);
  });

  it("não vira bombardeio: 1 por hora por rede, 2 por hora e 6 por dia no total, e nada para quem não é operator", async () => {
    const w = setup({ limits: { mailboxPerDay: 1 } });
    await w.access.init();
    for (const email of [FIXED, A]) await w.browser().post("/api/auth/request", { email });
    const before = w.codes.length;
    const count = () => w.codes.length - before;
    const flood = async (email: string) =>
      Promise.all(Array.from({ length: 40 }, (_, i) => w.browser(`198.51.100.${i}`).post("/api/auth/request", { email })));
    for (let i = 0; i < 5; i++) await w.browser("203.0.113.1").post("/api/auth/request", { email: FIXED });
    expect(count()).toBe(1);
    await flood(FIXED);
    expect(count()).toBe(2);
    for (let h = 1; h < 20; h++) {
      w.clock.t += HOUR;
      await flood(FIXED);
      await flood(A);
    }
    expect(count()).toBe(6);
    expect(new Set(w.codes.slice(before).map((c) => c.email))).toEqual(new Set([FIXED]));
  });

  it("não troca um código que ainda vale neste navegador e não gasta as cotas comuns", async () => {
    const w = setup({ limits: { mailboxPerDay: 1, codesPerHour: 5 } });
    await w.access.init();
    const b = w.browser();
    await b.post("/api/auth/request", { email: FIXED });
    const { code } = w.codes.at(-1)!;
    expect((await b.post("/api/auth/request", { email: FIXED })).status).toBe(429);
    expect(w.codes).toHaveLength(1);
    expect((await w.browser().post("/api/auth/request", { email: FIXED })).status).toBe(429);
    expect(w.codes).toHaveLength(2); // a reserva, em outro navegador
    expect((await b.post("/api/auth/verify", { email: FIXED, code })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await w.browser().post("/api/auth/request", { email: `p${i}@example.com` })).status).toBe(200);
    expect((await w.browser().post("/api/auth/request", { email: A })).status).toBe(503);
  });

  it("quem perde o papel perde a reserva", async () => {
    const w = setup({ limits: { mailboxPerDay: 2 } });
    const fixed = await w.enter(FIXED);
    await w.promoted(B, fixed);
    await fixed.ok("/api/people/revoke", { email: B, to: "member" });
    await w.browser().post("/api/auth/request", { email: B });
    const before = w.codes.length;
    expect((await w.browser().post("/api/auth/request", { email: B })).status).toBe(429);
    expect(w.codes).toHaveLength(before);
  });
});

describe("sessões", () => {
  it("até 10 por conta: sai a menos usada, e as de outras contas ficam", async () => {
    const w = setup({ limits: { mailboxPerDay: 100 } });
    const other = await w.enter(B);
    const devices: TestBrowser[] = [];
    for (let i = 0; i < MAX_SESSIONS_PER_ACCOUNT; i++) {
      devices.push(await w.enter(A));
      w.clock.t += 1000;
    }
    await devices[0]!.get("/api/auth/me"); // a primeira foi usada agora; a segunda é a menos usada
    const extra = await w.enter(A);
    const alive = await Promise.all([...devices, extra, other].map(async (d) => (await d.get("/api/auth/me")).status));
    expect(alive).toEqual([200, 401, ...Array<number>(8).fill(200), 200, 200]);
  });

  it("sair de todos os aparelhos encerra todas, inclusive a atual e na fila, e vale depois de um reinício", async () => {
    const w = setup();
    const [one, two, other] = [await w.enter(A), await w.enter(A), await w.enter(B)];
    const res = await one.post("/api/auth/logout-all");
    expect(res.headers.get("set-cookie")).toMatch(/^busu_session=;/);
    expect((await one.get("/api/auth/me")).status).toBe(401);
    expect(await (await two.get("/api/auth/me")).json()).toEqual({ error: "Entre para continuar." });
    expect((await other.get("/api/auth/me")).status).toBe(200);
    const next = w.restart();
    expect(await next.auth.authenticate(two.jar.get("busu_session"))).toBeNull();
    expect(await next.auth.authenticate(other.jar.get("busu_session"))).toMatchObject({ email: B });
  });

  /** Um armazenamento que segura cada gravação de sessões até o teste soltar. */
  function slowStore() {
    const inner = createMemoryDocStore();
    const waiting: (() => void)[] = [];
    const writes: string[] = [];
    const control = { hold: false, fail: false };
    const store: DocStore = {
      ...inner,
      async write(name, value) {
        const text = JSON.stringify(value);
        if (name === SESSIONS_DOC) {
          writes.push(text);
          if (control.hold) await new Promise<void>((resolve) => waiting.push(resolve));
          if (control.fail) throw new Error("o disco falhou");
        }
        await inner.write(name, value);
      },
    };
    return { store, waiting, writes, control };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

  it("uma gravação à espera, com o estado mais recente; quem muda só recebe a resposta depois da sua", async () => {
    const { store, waiting, writes, control } = slowStore();
    const codes: string[] = [];
    const auth = createAuthService({ store, mailer: { sendLoginCode: async (_e, code) => void codes.push(code) } });
    const tokens: string[] = [];
    for (let i = 0; i < 6; i++) {
      const asked = await auth.requestCode(`p${i}@example.com`, `10.0.0.${i}`);
      if (!asked.ok) throw new Error("sem código");
      const entered = await auth.verifyCode(`p${i}@example.com`, codes.at(-1)!, "10.0.0.1", asked.challenge);
      if (entered.ok) tokens.push(entered.token);
    }
    const start = writes.length;
    control.hold = true;
    const done: number[] = [];
    const first = auth.logout(tokens[0]).then(() => void done.push(0));
    await tick(); // a primeira gravação começou
    const rest = [1, 2, 3, 4].map((i) => auth.logout(tokens[i]).then(() => void done.push(i)));
    await tick();
    expect(writes.length - start).toBe(1);
    expect(done).toEqual([]);
    waiting.shift()!();
    await first;
    await tick();
    expect(done).toEqual([0]); // os outros esperam a gravação que leva as mudanças deles
    expect(writes.length - start).toBe(2); // quatro saídas, uma gravação
    expect(Object.keys((JSON.parse(writes.at(-1)!) as { sessions: object }).sessions)).toHaveLength(1);
    waiting.shift()!();
    await Promise.all(rest);
    expect(done).toHaveLength(5);
  });

  it("se a gravação falha, sair de todos avisa e nada fica pela metade; a seguinte grava", async () => {
    const { store, control } = slowStore();
    const w = setup({ store });
    const a = await w.enter(A);
    control.fail = true;
    expect((await a.post("/api/auth/logout-all")).status).toBe(503);
    expect((await a.get("/api/auth/me")).status).toBe(200);
    control.fail = false;
    expect((await a.post("/api/auth/logout-all")).status).toBe(200);
    expect((await a.get("/api/auth/me")).status).toBe(401);
  });

  it("se as sessões não gravam, a remoção ainda vale, agora e depois de um reinício", async () => {
    const { store, control } = slowStore();
    const w = setup({ store });
    const fixed = await w.enter(FIXED);
    const a = await w.member(A, fixed);
    control.fail = true;
    await fixed.ok("/api/people/remove", { email: A });
    expect((await a.get("/api/account")).status).toBe(401);
    control.fail = false;
    const next = w.restart();
    const device = next.browser();
    device.jar.set("busu_session", a.jar.get("busu_session")!);
    expect((await device.get("/api/account")).status).toBe(403);
    expect((await device.status()).status).toBe("removed");
  });
});
