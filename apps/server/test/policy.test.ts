/** Todas as rotas registradas, e quem pode chamar cada uma. Uma rota nova sem regra derruba este teste. */

import { beforeEach, describe, expect, it } from "vitest";
import { type Level, levelFor, POLICY } from "../src/access/policy.ts";
import { FIXED, setup, type TestBrowser, type World } from "./access-helpers.ts";

const WHO = ["none", "pending", "refused", "removed", "member", "operator", "fixed"] as const;
type Who = (typeof WHO)[number];

/** O que a guarda responde: `null` é "passa" (a rota responde por si). */
const EXPECTED: Record<Level, Record<Who, 401 | 403 | null>> = {
  public: { none: null, pending: null, refused: null, removed: null, member: null, operator: null, fixed: null },
  session: { none: 401, pending: null, refused: null, removed: null, member: null, operator: null, fixed: null },
  access: { none: 401, pending: 403, refused: 403, removed: 403, member: null, operator: null, fixed: null },
  member: { none: 401, pending: 403, refused: 403, removed: 403, member: null, operator: 403, fixed: 403 },
  operator: { none: 401, pending: 403, refused: 403, removed: 403, member: 403, operator: null, fixed: null },
  fixed: { none: 401, pending: 403, refused: 403, removed: 403, member: 403, operator: 403, fixed: null },
};

const registered = (w: World) => [
  ...new Set(w.app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api") && !r.path.endsWith("/nova")).map((r) => `${r.method} ${r.path}`)),
];

let world: World;
let people: Record<Who, TestBrowser>;
beforeEach(async () => {
  world = setup({
    extra: (app) => {
      // rotas "futuras", que ninguém pôs na tabela
      app.get("/api/nova", (c) => c.json({ segredo: true }));
      app.get("/api/people/nova", (c) => c.json({ segredo: true }));
    },
  });
  const fixed = await world.enter(FIXED);
  const refused = await world.enter("refused@example.com");
  await fixed.ok("/api/people/refuse", { email: "refused@example.com" });
  await world.member("removed@example.com", fixed);
  await fixed.ok("/api/people/remove", { email: "removed@example.com" });
  people = {
    none: world.browser(),
    pending: await world.enter("pending@example.com"),
    refused,
    removed: await world.enter("removed@example.com"),
    member: await world.member("member@example.com", fixed),
    operator: await world.promoted("promoted@example.com", fixed),
    fixed,
  };
});

describe("tabela de rotas", () => {
  it("tem todas as rotas registradas, e só elas", () => {
    expect(registered(setup()).sort()).toEqual(Object.keys(POLICY).sort());
  });

  it("cada rota, com cada tipo de pessoa", async () => {
    for (const route of registered(world)) {
      if (route.includes("logout")) continue; // encerraria a sessão; o nível dela é conferido à parte
      const [method, path] = route.split(" ") as [string, string];
      for (const who of WHO) {
        // corpo vazio: passa pela guarda e para na validação da própria rota, sem mudar nada
        const bodies = path.startsWith("/api/access/") ? "[]" : {};
        const res = await people[who].call(method, path, method === "GET" ? undefined : bodies);
        const reason = ((await res.clone().json().catch(() => ({}))) as { reason?: string }).reason;
        const expected = EXPECTED[POLICY[route]!][who];
        const stopped = reason === "no_access" || reason === "forbidden" ? 403 : res.status === 401 && path !== "/api/auth/me" ? 401 : null;
        expect(stopped, `${route} como ${who} (${res.status})`).toBe(expected);
        if (!path.startsWith("/api/invite-optout")) expect(res.headers.get("cache-control"), route).toBe("no-store");
      }
    }
  });

  it("logout-all exige sessão e vale para quem está na fila", async () => {
    expect((await people.none.post("/api/auth/logout-all")).status).toBe(401);
    expect((await people.pending.post("/api/auth/logout-all")).status).toBe(200);
    expect((await people.pending.get("/api/auth/me")).status).toBe(401);
  });

  it("rota que a tabela não conhece: nega a quem não tem acesso, em qualquer método e grafia", async () => {
    for (const who of ["pending", "refused", "removed"] as const) {
      for (const path of ["/api/nova", "/api/auth/nova", "/api/account/", "/api/%61ccount", "/api//account", "/api/auth/me/", "/api/people"]) {
        expect((await people[who].get(path)).status, `${who} ${path}`).toBe(403);
      }
      expect((await people[who].call("HEAD", "/api/account")).status).toBe(403);
      expect((await people[who].call("DELETE", "/api/auth/me", "{}")).status).toBe(403);
    }
    expect((await people.none.get("/api/nova")).status).toBe(401);
    expect((await people.member.get("/api/nova")).status).toBe(200);
    expect((await people.member.get("/api/people/nova")).status).toBe(403);
    expect((await people.operator.get("/api/people/nova")).status).toBe(200);
    expect(levelFor("GET", "constructor")).toBe("access");
  });

  it("toda rota que muda algo exige Origin do próprio app, e a lista não revela nada em cache", async () => {
    for (const route of registered(world).filter((r) => !r.startsWith("GET "))) {
      const [method, path] = route.split(" ") as [string, string];
      const res = await people.fixed.call(method, path, "{}", { origin: "https://outro.example.com" });
      expect(res.status, route).toBe(403);
    }
    expect((await people.fixed.get("/api/auth/me")).status).toBe(200);
  });

  it("corpo grande demais nas rotas novas: 413", async () => {
    const big = { email: "a@example.com", pad: "x".repeat(2000) };
    for (const path of ["/api/people/approve", "/api/invites", "/api/access/cancel", "/api/invite-optout"]) {
      expect((await people.fixed.post(path, big)).status, path).toBe(413);
    }
  });
});
