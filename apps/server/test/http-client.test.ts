import { describe, expect, it } from "vitest";
import { MobilibusError } from "../src/source/mobilibus/errors.ts";
import { createMobilibusHttp } from "../src/source/mobilibus/http-client.ts";
import { createFakeClock, createFakeFetch, jsonResponse } from "./helpers.ts";

describe("cliente HTTP da Mobilibus", () => {
  it("monta a URL do projeto 916 e manda User-Agent identificado", async () => {
    const { fetch, calls } = createFakeFetch(() => jsonResponse([]));
    const clock = createFakeClock();
    const http = createMobilibusHttp({ fetch, now: clock.now, sleep: clock.sleep });

    await http.get("timetable", { route_id: 942353 });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://mobilibus.com/api/timetable?project_id=916&route_id=942353",
    );
    expect(calls[0]?.headers["User-Agent"]).toMatch(/^busu\//);
  });

  it("faz uma chamada por vez, na ordem, com a pausa mínima (padrão 1000 ms)", async () => {
    const clock = createFakeClock();
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const startTimes: number[] = [];
    const { fetch } = createFakeFetch(async (url) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      startTimes.push(clock.now());
      log.push(url.searchParams.get("stop_id") ?? "?");
      await Promise.resolve(); // cede a vez, para dar chance a outra chamada se encavalar
      clock.advance(200); // a chamada leva 200 ms
      running--;
      return jsonResponse({});
    });
    const http = createMobilibusHttp({ fetch, now: clock.now, sleep: clock.sleep });

    await Promise.all([
      http.get("departures", { stop_id: 1 }),
      http.get("departures", { stop_id: 2 }),
      http.get("departures", { stop_id: 3 }),
    ]);

    expect(log).toEqual(["1", "2", "3"]);
    expect(maxRunning).toBe(1);
    // a 2ª só começa 1000 ms depois do fim da 1ª (que durou 200 ms)
    const [t1, t2, t3] = startTimes as [number, number, number];
    expect(t2 - t1).toBe(200 + 1000);
    expect(t3 - t2).toBe(200 + 1000);
  });

  it("respeita a pausa configurada e não espera quando já passou tempo suficiente", async () => {
    const clock = createFakeClock();
    const { fetch } = createFakeFetch(() => jsonResponse({}));
    const http = createMobilibusHttp({
      fetch,
      now: clock.now,
      sleep: clock.sleep,
      minPauseMs: 250,
    });

    await http.get("routes");
    expect(clock.sleeps).toEqual([]); // a primeira não espera
    await http.get("routes");
    expect(clock.sleeps).toEqual([250]);
    clock.advance(400); // passou mais que a pausa
    await http.get("routes");
    expect(clock.sleeps).toEqual([250]);
  });

  it("uma chamada que falha não trava a fila", async () => {
    const clock = createFakeClock();
    let n = 0;
    const { fetch } = createFakeFetch(() =>
      ++n === 1 ? jsonResponse({}, 500) : jsonResponse({ ok: 1 }),
    );
    const http = createMobilibusHttp({ fetch, now: clock.now, sleep: clock.sleep });

    const first = http.get("routes");
    const second = http.get("routes");
    await expect(first).rejects.toBeInstanceOf(MobilibusError);
    await expect(second).resolves.toEqual({ ok: 1 });
    expect(clock.sleeps).toEqual([1000]); // a pausa vale mesmo depois de uma falha
  });

  it("erro HTTP vira erro tipado com o status", async () => {
    const { fetch } = createFakeFetch(() => jsonResponse({ error: "Cannot read x" }, 500));
    const http = createMobilibusHttp({ fetch });
    const error = await http.get("stops").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MobilibusError);
    expect(error).toMatchObject({ kind: "http", status: 500, endpoint: "stops" });
  });

  it("falha de rede vira erro tipado", async () => {
    const http = createMobilibusHttp({
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(http.get("routes")).rejects.toMatchObject({ kind: "network" });
  });

  it("resposta que não é JSON vira erro tipado", async () => {
    const { fetch } = createFakeFetch(() => new Response("<html>404</html>", { status: 200 }));
    const http = createMobilibusHttp({ fetch });
    await expect(http.get("routes")).rejects.toMatchObject({ kind: "invalid-response" });
  });

  it("estoura o tempo limite", async () => {
    const hang = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    const http = createMobilibusHttp({ fetch: hang, timeoutMs: 20 });
    await expect(http.get("routes")).rejects.toMatchObject({ kind: "timeout" });
  });
});
