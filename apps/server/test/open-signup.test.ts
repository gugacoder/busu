/** Cadastro aberto: código preso ao navegador, cotas de envio e validação do e-mail. */

import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { mailboxKey, normalizeEmail } from "../src/auth/email.ts";
import { DEV_LOGIN_COOKIE, LOGIN_COOKIE, SESSION_COOKIE } from "../src/auth/route.ts";
import { type AuthLimits, CODE_TTL_MS, createAuthService } from "../src/auth/service.ts";
import { createMemoryDocStore } from "../src/auth/store.ts";
import { networkKeys } from "../src/network-key.ts";
import { createQuota } from "../src/quota.ts";
import { cookiesOf } from "./helpers.ts";

const ORIGIN = "http://localhost";
const EMAIL = "teste@example.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function setup(opts: { allowed?: string[]; secureCookie?: boolean; limits?: Partial<AuthLimits> } = {}) {
  const clock = { t: 1_700_000_000_000 };
  const sent: { email: string; code: string }[] = [];
  const logs: string[] = [];
  const store = createMemoryDocStore();
  const service = createAuthService({
    store,
    mailer: {
      async sendLoginCode(email, code) {
        sent.push({ email, code });
      },
    },
    allowedEmails: opts.allowed ?? [],
    now: () => clock.t,
    log: (line) => logs.push(line),
    ...(opts.limits ? { limits: opts.limits } : {}),
  });
  const app = createApp({
    auth: { service, secureCookie: opts.secureCookie === true, remoteAddress: (c) => c.req.header("x-test-ip") },
  });

  /** Um navegador: um IP e os seus cookies. */
  function browser(ip: string) {
    const jar = new Map<string, string>();
    const post = async (path: string, body: unknown) => {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const res = await app.request(path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-test-ip": ip,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      });
      for (const pair of cookiesOf(res)) jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
      return res;
    };
    return {
      jar,
      ask: (email = EMAIL) => post("/api/auth/request", { email }),
      verify: (code: string, email = EMAIL) => post("/api/auth/verify", { email, code }),
    };
  }
  const lastCode = () => sent.at(-1)!.code;
  return { app, clock, sent, logs, store, service, browser, lastCode };
}

const wrongFor = (code: string, n = 1) => String((Number(code) + n) % 1_000_000).padStart(6, "0");
/** IPs diferentes, cada um numa rede. */
const ipOf = (n: number) => `198.51.${Math.floor(n / 250)}.${(n % 250) + 1}`;
const statusesOf = async (work: Promise<Response>[]) => (await Promise.all(work)).map((r) => r.status);
const count = (list: number[], status: number) => list.filter((s) => s === status).length;

describe("código preso ao navegador que o pediu", () => {
  it("30 erros em paralelo de outra pessoa, sem cookie e com o próprio desafio, não trancam ninguém", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    const noCookie = s.browser(ipOf(2));
    expect(await statusesOf(Array.from({ length: 30 }, (_, i) => noCookie.verify(wrongFor(code, i + 1))))).toEqual(Array(30).fill(400));
    const b = s.browser(ipOf(3));
    await b.ask();
    const codeB = s.lastCode();
    await Promise.all(Array.from({ length: 30 }, (_, i) => b.verify(wrongFor(codeB, i + 1))));
    expect((await a.verify(code)).status).toBe(200);
  });

  it("outro navegador pede código para o mesmo e-mail e gasta a cota dele: o primeiro código vale, e a pessoa ainda pede", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    const b = s.browser(ipOf(2));
    s.clock.t += 61_000;
    for (let i = 0; i < 3; i++) {
      expect((await b.ask()).status).toBe(200);
      s.clock.t += 61_000;
    }
    expect((await b.ask()).status).toBe(429);
    expect((await a.verify(code)).status).toBe(200);
    expect((await s.browser(ipOf(3)).ask()).status).toBe(200);
  });

  it("o código certo falha sem cookie, com o cookie de outro e com outro e-mail, sem gastar o desafio", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    const b = s.browser(ipOf(2));
    await b.ask("outra@example.com");
    const none = s.browser(ipOf(3));
    const answers = [];
    for (let i = 0; i < 4; i++) {
      answers.push(await none.verify(code), await b.verify(code), await a.verify(code, "outra@example.com"));
    }
    const bodies = await Promise.all(answers.map((r) => r.text()));
    expect(answers.every((r) => r.status === 400)).toBe(true);
    expect(new Set(bodies).size).toBe(1);
    expect((await a.verify(code)).status).toBe(200);
  });

  it("em paralelo, só 3 palpites são avaliados e o código certo falha depois; noutro desafio o 3º acerta", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    // o certo vai em 4º, 5º...: se mais de 3 fossem avaliados, entraria
    const guesses = [1, 2, 3].map((n) => wrongFor(code, n)).concat(Array<string>(7).fill(code));
    expect(await statusesOf(guesses.map((g) => a.verify(g)))).toEqual(Array(10).fill(400));
    expect((await a.verify(code)).status).toBe(400);

    s.clock.t += MIN;
    await a.ask();
    const second = s.lastCode();
    await a.verify(wrongFor(second, 1));
    await a.verify(wrongFor(second, 2));
    expect((await a.verify(second)).status).toBe(200);
  });

  it("quatro acertos em paralelo criam uma sessão só", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    const statuses = await statusesOf([1, 2, 3, 4].map(() => a.verify(code)));
    expect(count(statuses, 200)).toBe(1);
    await s.service.flush();
    const doc = JSON.parse(s.store.docs.get("sessions")!) as { sessions: object };
    expect(Object.keys(doc.sessions)).toHaveLength(1);
  });

  it("reenvio no mesmo navegador troca só o desafio dele", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    const b = s.browser(ipOf(2));
    await b.ask();
    const codeB = s.lastCode();
    await a.ask();
    const first = s.lastCode();
    const oldJar = new Map(a.jar);
    s.clock.t += MIN;
    await a.ask();
    const second = s.lastCode();
    // com o cookie antigo de volta: o código antigo não vale mais
    const replay = s.browser(ipOf(1));
    for (const [k, v] of oldJar) replay.jar.set(k, v);
    expect((await replay.verify(first)).status).toBe(400);
    expect((await a.verify(second)).status).toBe(200);
    expect((await b.verify(codeB)).status).toBe(200);
  });

  it("as recusas 429 e 503 não trocam o cookie nem o código; código vencido falha", async () => {
    const s = setup({ limits: { codesPerHour: 2 } });
    const a = s.browser(ipOf(1));
    await a.ask();
    const code = s.lastCode();
    const limited = await a.ask();
    expect(limited.status).toBe(429);
    expect(limited.headers.getSetCookie()).toEqual([]);
    const late = s.browser(ipOf(2));
    await late.ask();
    const lateCode = s.lastCode();
    const exhausted = await a.ask();
    expect(exhausted.status).toBe(503);
    expect(exhausted.headers.getSetCookie()).toEqual([]);
    expect((await a.verify(code)).status).toBe(200);
    s.clock.t += CODE_TTL_MS;
    expect((await late.verify(lateCode)).status).toBe(400);
  });

  it("cookie com os atributos certos em produção, e funcional por HTTP em desenvolvimento", async () => {
    const prod = setup({ secureCookie: true });
    const a = prod.browser(ipOf(1));
    const header = (await a.ask()).headers.getSetCookie()[0]!;
    expect(header).toMatch(new RegExp(`^${LOGIN_COOKIE}=[A-Za-z0-9_-]{43};`));
    for (const part of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=600"]) {
      expect(header.split("; ")).toContain(part);
    }
    expect(header).not.toMatch(/Domain=/i);
    const entered = await a.verify(prod.lastCode());
    expect(entered.status).toBe(200);
    // ao entrar, o desafio sai do navegador
    expect(entered.headers.getSetCookie().some((h) => h.startsWith(`${LOGIN_COOKIE}=;`) && h.includes("Max-Age=0"))).toBe(true);

    const dev = setup();
    const b = dev.browser(ipOf(1));
    const devHeader = (await b.ask()).headers.getSetCookie()[0]!;
    expect(devHeader).toMatch(new RegExp(`^${DEV_LOGIN_COOKIE}=`));
    expect(devHeader).not.toMatch(/Secure/);
    expect((await b.verify(dev.lastCode())).status).toBe(200);
    expect(b.jar.has(SESSION_COOKIE)).toBe(true);
  });

  it("modo lista: dentro e fora dela, as mesmas respostas, cookies e limites", async () => {
    const s = setup({ allowed: ["dona@example.com"], limits: { requestsPerNet: 100 } });
    const run = async (email: string, ip: string) => {
      const b = s.browser(ip);
      const seen: unknown[] = [];
      const note = async (res: Response) => {
        const cookies = res.headers.getSetCookie().map((h) => h.replace(/=[A-Za-z0-9_-]{43};/, "=X;"));
        seen.push([res.status, await res.text(), cookies, res.headers.get("retry-after")]);
      };
      for (let i = 0; i < 5; i++) {
        await note(await b.ask(email));
        await note(await b.ask(email));
        for (let j = 0; j < 4; j++) await note(await b.verify("000000", email));
        s.clock.t += MIN;
      }
      return seen;
    };
    const start = s.clock.t;
    const inside = await run("dona@example.com", ipOf(1));
    s.clock.t = start; // os mesmos instantes, outra rede e outra caixa
    const outside = await run("outra@example.com", ipOf(2));
    expect(outside).toEqual(inside);
    expect(inside.map((x) => (x as [number])[0])).toContain(429);
    expect(new Set(s.sent.map((m) => m.email))).toEqual(new Set(["dona@example.com"]));
  });
});

describe("cotas por rede e total", () => {
  it("7º envio na hora e 21º no dia barrados por rede, mesmo em paralelo e trocando de e-mail; outra rede continua", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    const statuses = await statusesOf(Array.from({ length: 10 }, (_, i) => a.ask(`p${i}@example.com`)));
    expect(count(statuses, 200)).toBe(6);
    expect(s.sent).toHaveLength(6);
    expect((await s.browser(ipOf(2)).ask("fora@example.com")).status).toBe(200);
    let mine = 6;
    for (let h = 1; h < 5; h++) {
      s.clock.t += HOUR;
      const more = await statusesOf(Array.from({ length: 8 }, (_, i) => a.ask(`q${h}-${i}@example.com`)));
      mine += count(more, 200);
    }
    expect(mine).toBe(20);
    s.clock.t += 20 * HOUR;
    expect((await a.ask("novo@example.com")).status).toBe(200);
  });

  it("IPv6: o /64 divide a cota, e vários /64 respeitam o limite do /48 (12 por hora, 40 por dia)", async () => {
    const s = setup({ limits: { codesPerHour: 1000 } });
    for (let i = 0; i < 8; i++) {
      const res = await s.browser(`2001:db8:1:1::${i + 1}`).ask(`a${i}@example.com`);
      expect(res.status).toBe(i < 6 ? 200 : 429);
    }
    let day = 6;
    let n = 0;
    const burst = async () => {
      let ok = 0;
      for (let i = 0; i < 15; i++) {
        n += 1;
        if ((await s.browser(`2001:db8:1:${(n + 16).toString(16)}::1`).ask(`b${n}@example.com`)).status === 200) ok += 1;
      }
      return ok;
    };
    const first = await burst();
    expect(first).toBe(6); // 6 + 6 = 12 no /48
    day += first;
    for (let h = 0; h < 4; h++) {
      s.clock.t += HOUR;
      day += await burst();
    }
    expect(day).toBe(40);
    expect((await s.browser("2001:db8:2::1").ask("outra-rede@example.com")).status).toBe(200);
  });

  it("formas diferentes do mesmo endereço geram a mesma chave", () => {
    const key = networkKeys("2001:db8:1:2::5");
    expect(key).toEqual({ net: "2001:db8:1:2::/64", wide: "2001:db8:1::/48" });
    for (const same of ["2001:0DB8:0001:0002:0:0:0:5", "2001:db8:1:2:ffff::", "[2001:db8:1:2::9]", "2001:db8:1:2::192.0.2.1", "2001:db8:1:2::1%eth0"]) {
      expect(networkKeys(same), same).toEqual(key);
    }
    for (const v4 of ["192.0.2.1", "::ffff:192.0.2.1", "::FFFF:c000:201", "0:0:0:0:0:ffff:c000:0201"]) {
      expect(networkKeys(v4), v4).toEqual({ net: "192.0.2.1", wide: null });
    }
    expect(networkKeys("::ffff:192.0.2.2").net).toBe("192.0.2.2");
    for (const bad of ["unknown", "1:2:3", "1::2::3", "999.1.1.1", ""]) expect(networkKeys(bad).net[0], bad).toBe("?");
  });

  it("o 31º na hora e o 501º no dia não saem; as janelas renovam e a recusa não gasta cota", async () => {
    const s = setup();
    let n = 0;
    const askNew = () => s.browser(ipOf(++n)).ask(`p${n}@example.com`);
    for (let i = 0; i < 30; i++) expect((await askNew()).status).toBe(200);
    const blocked = s.browser("203.0.113.1");
    for (let i = 0; i < 8; i++) expect((await blocked.ask("alvo@example.com")).status).toBe(503);
    expect(s.sent).toHaveLength(30);
    expect(s.logs.filter((l) => l.includes("teto de 30 códigos por hora"))).toHaveLength(1);
    expect(s.logs.join("\n")).not.toMatch(/alvo|\b\d{6}\b/);
    s.clock.t += HOUR;
    expect((await blocked.ask("alvo@example.com")).status).toBe(200);
    expect(s.logs.some((l) => l.startsWith("login: 8 pedido(s)"))).toBe(true);

    for (let h = 0; h < 16; h++) {
      for (let i = 0; i < 30; i++) if ((await askNew()).status !== 200) break;
      s.clock.t += HOUR;
    }
    expect(s.sent).toHaveLength(500);
    expect((await askNew()).status).toBe(503);
    expect(s.logs.some((l) => l.includes("teto de 500 códigos por dia"))).toBe(true);
    s.clock.t += 8 * HOUR;
    expect((await askNew()).status).toBe(200);
  });

  it("total em paralelo: nunca passa do teto", async () => {
    const s = setup({ limits: { codesPerHour: 5 } });
    const statuses = await statusesOf(Array.from({ length: 20 }, (_, i) => s.browser(ipOf(i)).ask(`p${i}@example.com`)));
    expect([count(statuses, 200), count(statuses, 503)]).toEqual([5, 15]);
    expect(s.sent).toHaveLength(5);
  });

  it("total esgotado, cadastro aberto: com conta, sem conta ou já com cota gasta, a resposta é idêntica", async () => {
    const s = setup({ limits: { codesPerHour: 1 } });
    const a = s.browser(ipOf(1));
    await a.ask();
    await a.verify(s.lastCode());
    const answers = [];
    for (const [ip, email] of [[ipOf(1), EMAIL], [ipOf(2), EMAIL], [ipOf(3), "nova@example.com"]] as const) {
      const res = await s.browser(ip).ask(email);
      answers.push([res.status, await res.text(), [...res.headers]]);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(answers[0]![0]).toBe(503);
    expect(answers[0]![1]).toContain("Não conseguimos enviar códigos agora. Tente mais tarde.");
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });

  it("total esgotado com lista: todos recebem ok, e quem está fora não gasta o total", async () => {
    const s = setup({ allowed: ["a@example.com", "b@example.com"], limits: { codesPerHour: 1 } });
    expect((await s.browser(ipOf(1)).ask("fora@example.com")).status).toBe(200);
    expect((await s.browser(ipOf(2)).ask("a@example.com")).status).toBe(200);
    const inside = await s.browser(ipOf(3)).ask("b@example.com");
    const outside = await s.browser(ipOf(4)).ask("fora2@example.com");
    expect([inside.status, outside.status]).toEqual([200, 200]);
    expect(await outside.text()).toBe(await inside.text());
    expect(inside.headers.getSetCookie()).toHaveLength(1);
    expect(outside.headers.getSetCookie()).toHaveLength(1);
    expect(s.sent.map((m) => m.email)).toEqual(["a@example.com"]);
  });
});

describe("cotas por caixa e endereços aceitos", () => {
  it("11º envio em 24 h para a mesma caixa barrado, com várias redes, +tag e pontos no Gmail", async () => {
    const s = setup();
    const forms = ["v.itima@gmail.com", "vitima+1@gmail.com", "vitima@googlemail.com", "vi.ti.ma+x+y@gmail.com"];
    for (let i = 0; i < 10; i++) expect((await s.browser(ipOf(i)).ask(forms[i % forms.length])).status).toBe(200);
    expect((await s.browser(ipOf(50)).ask("vitima@gmail.com")).status).toBe(429);
    expect((await s.browser(ipOf(50)).ask("outra@gmail.com")).status).toBe(200);
    // o envio vai para o endereço como foi digitado, não para a chave da cota
    expect(s.sent[0]!.email).toBe("v.itima@gmail.com");
    s.clock.t += DAY;
    expect((await s.browser(ipOf(51)).ask("vitima@gmail.com")).status).toBe(200);
  });

  it("pela mesma rede: 1 por minuto, 3 em 15 minutos e 5 em 24 h", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    const step = async (ms: number) => {
      s.clock.t += ms;
      return (await a.ask()).status;
    };
    expect(await step(0)).toBe(200);
    expect(await step(59_000)).toBe(429);
    expect(await step(1_000)).toBe(200);
    expect(await step(MIN)).toBe(200);
    expect(await step(MIN)).toBe(429); // 4º em 15 min
    expect(await step(15 * MIN)).toBe(200);
    expect(await step(MIN)).toBe(200);
    expect(await step(HOUR)).toBe(429); // 6º no dia
    expect(s.sent).toHaveLength(5);
  });

  it("formatos perigosos recebem 400, sem envio nem gasto de cota; +tag comum vale", async () => {
    const s = setup();
    const a = s.browser(ipOf(1));
    const bad = [
      "<victim@example.com>",
      "x<victim@example.com>",
      "a,victim@example.com",
      "a;victim@example.com",
      "victim@example.com\n",
      "victim@example.com\r\nBcc: x@example.com",
      "vic\u0000tim@example.com",
      "\u007fvictim@example.com",
      '"victim"@example.com',
      "victim(x)@example.com",
      "victim@[192.0.2.1]",
      "victim@192.0.2.1",
      "victim:x@example.com",
      "vic\\tim@example.com",
      "a@b@example.com",
      "vítima@example.com",
      "victim@exámple.com",
      "Kelvin@example.com",
      ".victim@example.com",
      "vic..tim@example.com",
      "victim@-example.com",
      `${"a".repeat(65)}@example.com`,
    ];
    for (const email of bad) expect((await a.ask(email)).status, JSON.stringify(email)).toBe(400);
    expect(s.sent).toHaveLength(0);
    for (let i = 0; i < 6; i++) expect((await a.ask(`ok${i}+tag@example.com`)).status).toBe(200);
    expect(s.sent[0]!.email).toBe("ok0+tag@example.com");
    expect(normalizeEmail("a@xn--exmple-qta.com")).toBe("a@xn--exmple-qta.com");
  });

  it("a@ e a+x@ dividem a cota, mas são contas separadas", async () => {
    expect(mailboxKey("a+x@example.com")).toBe(mailboxKey("a@example.com"));
    expect(mailboxKey("a.b@example.com")).not.toBe(mailboxKey("ab@example.com"));
    const s = setup();
    const a = s.browser(ipOf(1));
    await a.ask("a@example.com");
    expect((await a.ask("a+x@example.com")).status).toBe(429);
    expect(await (await a.verify(s.lastCode(), "a@example.com")).json()).toEqual({ email: "a@example.com" });
    const b = s.browser(ipOf(2));
    await b.ask("a+x@example.com");
    expect((await b.verify(s.lastCode(), "a@example.com")).status).toBe(400);
    expect(await (await b.verify(s.lastCode(), "a+x@example.com")).json()).toEqual({ email: "a+x@example.com" });
  });
});

describe("cota em memória", () => {
  it("cheia: recusa chave nova e não apaga as ativas; as vencidas abrem espaço", () => {
    let t = 0;
    const q = createQuota({ limit: 1, windowMs: 1000, now: () => t, maxKeys: 2 });
    for (const key of ["a", "b"]) {
      expect(q.wait(key)).toBe(0);
      q.take(key);
    }
    for (let i = 0; i < 100; i++) expect(q.wait(`novo${i}`)).toBeGreaterThan(0);
    expect(q.size).toBe(2);
    expect(q.wait("a")).toBe(1);
    t = 1000;
    expect(q.wait("novo")).toBe(0);
    expect(q.size).toBe(0);
  });
});
