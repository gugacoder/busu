import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildSendBody, createHostingerMailer } from "../src/mail/hostinger.ts";
import { createLogMailer, loginCodeMessage, maskEmail } from "../src/mail/mailer.ts";

const KEY = "chave-de-teste";
const FROM = "busu@example.com";

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

/** Um servidor falso da API de e-mail, só nesta máquina. Nenhum teste fala com a API de verdade. */
async function fakeApi(opts: { mailboxes?: unknown; meStatus?: number; sendStatus?: number; delayMs?: number } = {}) {
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      const answer = () => {
        if (req.url === "/api/v1/me") {
          res.writeHead(opts.meStatus ?? 200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              data: {
                mailboxes: opts.mailboxes ?? [
                  { address: "outra@example.com", resourceId: "mb-outra" },
                  { address: "Busu@Example.com", resourceId: "mb-busu" },
                ],
              },
            }),
          );
        } else {
          res.writeHead(opts.sendStatus ?? 204);
          res.end();
        }
      };
      if (opts.delayMs) setTimeout(answer, opts.delayMs);
      else answer();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, baseUrl, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("envio pela Hostinger Mail API (servidor falso)", () => {
  let api: Awaited<ReturnType<typeof fakeApi>> | null = null;
  afterEach(async () => {
    await api?.close();
    api = null;
  });

  it("descobre a caixa de MAIL_FROM e envia por ela, no contrato combinado", async () => {
    api = await fakeApi();
    const logs: string[] = [];
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl + "/", log: (l) => logs.push(l) });
    await mailer.sendLoginCode("teste@example.com", "123456");

    const [me, send] = api.seen;
    expect(me).toMatchObject({ method: "GET", url: "/api/v1/me" });
    expect(me!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(me!.headers.accept).toBe("application/json");
    expect(send).toMatchObject({ method: "POST", url: "/api/v1/mailboxes/mb-busu/send" });
    expect(send!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(send!.headers["content-type"]).toBe("application/json");
    const body = JSON.parse(send!.body) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["displayName", "subject", "text", "to"]);
    expect(body["to"]).toEqual(["teste@example.com"]);
    expect(body["displayName"]).toBe("Busu");
    // o código abre o assunto (lido na notificação do celular); o corpo traz o código e a validade
    expect(body["subject"]).toBe("123456 é o seu código do Busu");
    expect(body["text"]).toContain("123456");
    expect(body["text"]).toContain("10 minutos");

    // o registro: só status e destinatário mascarado
    expect(logs).toEqual(["e-mail de login: status 204 para t***@example.com"]);
    expect(logs.join(" ")).not.toContain("123456");
    expect(logs.join(" ")).not.toContain(KEY);
  });

  it("a caixa é descoberta uma vez só", async () => {
    api = await fakeApi();
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl, log: () => undefined });
    await mailer.sendLoginCode("a@example.com", "111111");
    await mailer.sendLoginCode("b@example.com", "222222");
    expect(api.seen.map((r) => r.url)).toEqual(["/api/v1/me", "/api/v1/mailboxes/mb-busu/send", "/api/v1/mailboxes/mb-busu/send"]);
  });

  it("sem a caixa de MAIL_FROM na chave: erro claro, e nada é enviado pela primeira da lista", async () => {
    api = await fakeApi({ mailboxes: [{ address: "outra@example.com", resourceId: "mb-outra" }] });
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl, log: () => undefined });
    await expect(mailer.sendLoginCode("teste@example.com", "123456")).rejects.toThrow(/não tem a caixa de MAIL_FROM/);
    expect(api.seen.map((r) => r.url)).toEqual(["/api/v1/me"]);
    // a falha não fica em cache: a próxima tentativa procura de novo
    await expect(mailer.sendLoginCode("teste@example.com", "123456")).rejects.toThrow();
    expect(api.seen).toHaveLength(2);
  });

  it("chave recusada na consulta das caixas", async () => {
    api = await fakeApi({ meStatus: 401 });
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl, log: () => undefined });
    const error = await mailer.sendLoginCode("teste@example.com", "123456").catch((e: Error) => e);
    expect((error as Error).message).toMatch(/status 401/);
    expect((error as Error).message).not.toContain(KEY);
  });

  it("envio que não responde 204 é falha, sem vazar o código", async () => {
    api = await fakeApi({ sendStatus: 500 });
    const logs: string[] = [];
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl, log: (l) => logs.push(l) });
    const error = await mailer.sendLoginCode("teste@example.com", "123456").catch((e: Error) => e);
    expect((error as Error).message).toMatch(/status 500/);
    expect((error as Error).message + logs.join(" ")).not.toContain("123456");
  });

  it("tem tempo limite", async () => {
    api = await fakeApi({ delayMs: 300 });
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: api.baseUrl, timeoutMs: 40, log: () => undefined });
    await expect(mailer.sendLoginCode("teste@example.com", "123456")).rejects.toThrow(/demorou demais/);
  });

  it("servidor fora do ar", async () => {
    const mailer = createHostingerMailer({ apiKey: KEY, from: FROM, baseUrl: "http://127.0.0.1:1", log: () => undefined });
    await expect(mailer.sendLoginCode("teste@example.com", "123456")).rejects.toThrow(/não respondeu|demorou/);
  });
});

describe("peças do e-mail", () => {
  it("o corpo do envio sai de um lugar só", () => {
    const { subject, text } = loginCodeMessage("654321");
    expect(buildSendBody("a@example.com", { subject, text })).toEqual({ to: ["a@example.com"], subject, text, displayName: "Busu" });
  });

  it("mascara o destinatário", () => {
    expect(maskEmail("teste@example.com")).toBe("t***@example.com");
    expect(maskEmail("sem-arroba")).toBe("***");
  });

  it("o envio de desenvolvimento escreve o código no registro", async () => {
    const lines: string[] = [];
    await createLogMailer((l) => lines.push(l)).sendLoginCode("teste@example.com", "123456");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("teste@example.com");
    expect(lines[0]).toContain("123456");
  });
});
