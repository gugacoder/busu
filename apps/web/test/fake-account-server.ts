import { vi } from "vitest";

/*
  Um servidor de mentira para os testes de login e de conta: responde às rotas /api/auth/* e
  /api/account como o de verdade (sessão por "cookie" guardado aqui dentro, rev, 409).
  Entra no lugar do `fetch` global.
*/
export interface FakeAccount {
  rev: number;
  journeys: unknown[];
  places: unknown[];
  theme: string | null;
}

export interface FakeServer {
  /** Há sessão válida? (o cookie de verdade o JavaScript não vê) */
  session: boolean;
  email: string;
  /** O código que o "e-mail" entregaria. */
  code: string;
  account: FakeAccount;
  /** Sem rede: todo pedido falha como falha um fetch. */
  offline: boolean;
  /** Resposta forçada para o pedido de código (503, 429). */
  requestStatus: number | null;
  /** "MÉTODO caminho" de cada pedido, na ordem. */
  calls: string[];
  /** Os corpos dos PUT /api/account aceitos ou não. */
  puts: (FakeAccount & { baseRev: number })[];
  /** Chamado logo antes de responder a um PUT (para simular outro aparelho gravando no meio). */
  beforePut: (() => void) | null;
  count(call: string): number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function fakeAccountServer(init: Partial<Pick<FakeServer, "session" | "email" | "code" | "account">> = {}): FakeServer {
  const server: FakeServer = {
    session: init.session ?? false,
    email: init.email ?? "teste@example.com",
    code: init.code ?? "123456",
    account: init.account ?? { rev: 0, journeys: [], places: [], theme: null },
    offline: false,
    requestStatus: null,
    calls: [],
    puts: [],
    beforePut: null,
    count: (call) => server.calls.filter((c) => c === call).length,
  };

  const handler = async (input: RequestInfo | URL, options: RequestInit = {}) => {
    const path = String(input);
    const method = options.method ?? "GET";
    server.calls.push(`${method} ${path}`);
    if (server.offline) throw new TypeError("fetch failed");
    const body = typeof options.body === "string" ? (JSON.parse(options.body) as Record<string, unknown>) : {};

    if (path === "/api/auth/request") {
      if (server.requestStatus === 503) return json({ error: "Login indisponível: envio de e-mail não configurado." }, 503);
      if (server.requestStatus === 429) return json({ error: "Muitos pedidos de código. Espere um pouco e tente de novo.", retryAfterS: 30 }, 429);
      return json({ ok: true });
    }
    if (path === "/api/auth/verify") {
      if (body["code"] !== server.code) {
        return json({ error: "Código incorreto ou vencido. Confira os números ou peça um código novo." }, 400);
      }
      server.session = true;
      server.email = String(body["email"]);
      return json({ email: server.email });
    }
    if (path === "/api/auth/logout") {
      server.session = false;
      return json({ ok: true });
    }
    if (!server.session) return json({ error: "Entre para continuar." }, 401);
    if (path === "/api/auth/me") return json({ email: server.email });
    if (path === "/api/account" && method === "GET") return json({ email: server.email, updatedAt: null, ...server.account });
    if (path === "/api/account" && method === "PUT") {
      const put = body as unknown as FakeAccount & { baseRev: number };
      server.puts.push(put);
      server.beforePut?.();
      if (put.baseRev !== server.account.rev) return json({ error: "Outro aparelho gravou antes.", account: server.account }, 409);
      server.account = { rev: server.account.rev + 1, journeys: put.journeys, places: put.places, theme: put.theme };
      return json({ email: server.email, updatedAt: "2026-11-29T12:00:00.000Z", ...server.account });
    }
    return json({ error: "Rota de teste desconhecida." }, 404);
  };

  vi.stubGlobal("fetch", vi.fn(handler));
  return server;
}
