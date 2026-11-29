import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";

describe("servidor", () => {
  it("GET /health devolve { ok: true }", async () => {
    const res = await createApp().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("rota desconhecida devolve 404", async () => {
    const res = await createApp().request("/nao-existe");
    expect(res.status).toBe(404);
  });
});
