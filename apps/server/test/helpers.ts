import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AccessService } from "../src/access/service.ts";
import type { FetchLike } from "../src/source/mobilibus/http-client.ts";

/** Todo mundo com sessão é member: para os testes que não são sobre o acesso. */
export const everyoneIn = {
  standing: async () => "member",
  info: async () => ({ status: "active", role: "member" }),
  refresh: async () => undefined,
} as unknown as AccessService;

export const MEMBER_INFO = { status: "active", role: "member" };

const FIXTURES = fileURLToPath(new URL("./fixtures/mobilibus/", import.meta.url));

export function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(FIXTURES + name, "utf8"));
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Relógio e espera falsos: `sleep` só avança o relógio. */
export function createFakeClock(start = 1_000_000) {
  let current = start;
  const sleeps: number[] = [];
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      current += ms;
    },
  };
}

export interface RecordedCall {
  url: string;
  headers: Record<string, string>;
}

/** fetch falso que responde por uma função e anota as chamadas. Nunca toca a rede. */
export function createFakeFetch(handler: (url: URL) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    calls.push({ url: input, headers: { ...(init?.headers as Record<string, string>) } });
    return handler(new URL(input));
  };
  return { fetch, calls };
}

/** fetch falso que serve as fixtures reais, escolhidas pelo endpoint e pelo id. */
export function createFixtureFetch(files: Record<string, string>) {
  return createFakeFetch((url) => {
    const endpoint = url.pathname.split("/").pop() ?? "";
    const id =
      url.searchParams.get("trip_id") ??
      url.searchParams.get("route_id") ??
      url.searchParams.get("stop_id");
    const key = id ? `${endpoint}:${id}` : endpoint;
    const file = files[key];
    if (!file) return jsonResponse({ error: `sem fixture para ${key}` }, 404);
    return jsonResponse(readFixture(file));
  });
}

/** Os cookies que uma resposta manda guardar, como "nome=valor" (sem os apagados). */
export function cookiesOf(res: Response): string[] {
  return res.headers
    .getSetCookie()
    .map((header) => header.split(";")[0]!)
    .filter((pair) => !pair.endsWith("="));
}
