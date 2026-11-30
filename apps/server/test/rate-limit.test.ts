import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";

const places = { searchPlaces: () => [] } as never;

function app(opts: { limit: number; trustProxy?: boolean; now?: () => number }) {
  return createApp({ places, rateLimit: { windowMs: 60_000, remoteAddress: () => "10.0.0.1", ...opts } });
}
const get = (a: ReturnType<typeof app>, path: string, headers: Record<string, string> = {}) =>
  a.request(path, { headers });

describe("limite de pedidos por IP", () => {
  it("responde 429 com Retry-After depois do limite, só em /api/*", async () => {
    const a = app({ limit: 2 });
    expect((await get(a, "/api/nada")).status).not.toBe(429);
    expect((await get(a, "/api/nada")).status).not.toBe(429);
    const res = await get(a, "/api/nada");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await get(a, "/health")).status).toBe(200);
  });

  it("a janela renova com o tempo", async () => {
    let t = 0;
    const a = app({ limit: 1, now: () => t });
    await get(a, "/api/x");
    expect((await get(a, "/api/x")).status).toBe(429);
    t = 60_001;
    expect((await get(a, "/api/x")).status).not.toBe(429);
  });

  it("ignora X-Forwarded-For sem TRUST_PROXY", async () => {
    const a = app({ limit: 1 });
    await get(a, "/api/x", { "x-forwarded-for": "1.1.1.1" });
    expect((await get(a, "/api/x", { "x-forwarded-for": "2.2.2.2" })).status).toBe(429);
  });

  it("com TRUST_PROXY separa IPs pela última entrada do cabeçalho", async () => {
    const a = app({ limit: 1, trustProxy: true });
    await get(a, "/api/x", { "x-forwarded-for": "9.9.9.9, 1.1.1.1" });
    expect((await get(a, "/api/x", { "x-forwarded-for": "8.8.8.8, 2.2.2.2" })).status).not.toBe(429);
    expect((await get(a, "/api/x", { "x-forwarded-for": "7.7.7.7, 1.1.1.1" })).status).toBe(429);
  });

  it("IP:porta, em IPv4 e IPv6, conta como o mesmo IP", async () => {
    for (const [first, second, other] of [
      ["1.1.1.1:5000", "1.1.1.1:6000", "1.1.1.2:5000"],
      ["[2001:db8::1]:5000", "[2001:db8::1]:6000", "[2001:db8::2]:5000"],
      ["2001:db8::1:5000", "2001:db8::1:5000", "2001:db8::1:6000"], // sem colchetes não há porta: é o endereço inteiro
    ] as const) {
      const a = app({ limit: 1, trustProxy: true });
      await get(a, "/api/x", { "x-forwarded-for": first });
      expect((await get(a, "/api/x", { "x-forwarded-for": second })).status, second).toBe(429);
      expect((await get(a, "/api/x", { "x-forwarded-for": other })).status, other).not.toBe(429);
    }
  });

  it("limite 0 desliga", async () => {
    const a = app({ limit: 0 });
    for (let i = 0; i < 5; i++) expect((await get(a, "/api/x")).status).not.toBe(429);
  });
});
