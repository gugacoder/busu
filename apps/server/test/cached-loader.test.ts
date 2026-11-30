import { describe, expect, it } from "vitest";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { createMemoryStore } from "../src/cache/memory-store.ts";
import { MobilibusError } from "../src/source/mobilibus/errors.ts";
import { createFakeClock } from "./helpers.ts";

function setup() {
  const clock = createFakeClock();
  const cache = createCachedLoader({ store: createMemoryStore(), now: clock.now });
  let calls = 0;
  const loaderOf = (value: string) => async () => {
    calls++;
    return value;
  };
  return { clock, cache, loaderOf, calls: () => calls };
}

describe("releituras do cache", () => {
  /** Uma memória em que cada leitura demora uma volta, e conta quantas houve. */
  function slowStore() {
    const inner = createMemoryStore();
    const state = { reads: 0 };
    return {
      state,
      store: {
        async get(key: string) {
          state.reads++;
          const entry = await inner.get(key);
          await new Promise((resolve) => setTimeout(resolve, 0));
          return entry;
        },
        set: (key: string, entry: { value: unknown; storedAt: number }) => inner.set(key, entry),
      },
    };
  }

  it("recusas de outras chaves não fazem ninguém reler: o custo por chave não cresce com as contas", async () => {
    const perKey = async (owners: number) => {
      const { store, state } = slowStore();
      const cache = createCachedLoader({ store });
      const keys = 10;
      await Promise.all(
        Array.from({ length: owners }, (_, o) =>
          Promise.allSettled(
            Array.from({ length: keys }, (_, k) =>
              cache.load(`${o}-${k}`, 1000, () => Promise.reject(new Error("recusada")), { owner: `conta${o}` }),
            ),
          ),
        ),
      );
      return state.reads / (owners * keys);
    };
    expect(await perKey(1)).toBeLessThanOrEqual(2);
    expect(await perKey(20)).toBeLessThanOrEqual(2);
  });

  it("quem lia a chave enquanto a busca dela gravava relê e não busca de novo", async () => {
    const inner = createMemoryStore();
    let holdNext = false;
    let letGo = () => {};
    const cache = createCachedLoader({
      store: {
        async get(key) {
          const entry = await inner.get(key); // lê o valor antigo e só devolve depois
          if (holdNext) {
            holdNext = false;
            await new Promise<void>((resolve) => (letGo = resolve));
          }
          return entry;
        },
        set: (key, entry) => inner.set(key, entry),
      },
    });
    let calls = 0;
    let finish = () => {};
    const loader = async () => {
      calls++;
      await new Promise<void>((resolve) => (finish = resolve));
      return "novo";
    };
    const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
    const first = cache.load("k", 60_000, loader);
    await turn();
    holdNext = true;
    const second = cache.load("k", 60_000, loader);
    await turn();
    finish();
    expect((await first).data).toBe("novo");
    letGo();
    expect((await second).data).toBe("novo");
    expect(calls).toBe(1);
  });
});

describe("cache em duas camadas", () => {
  it("cache curto (20 s): vale até 20 s e depois busca de novo", async () => {
    const { clock, cache, loaderOf, calls } = setup();
    const SHORT = 20_000;

    const a = await cache.load("departures-1", SHORT, loaderOf("v1"));
    expect(a).toMatchObject({ data: "v1", stale: false, ageMs: 0 });

    clock.advance(19_999);
    const b = await cache.load("departures-1", SHORT, loaderOf("v2"));
    expect(b).toMatchObject({ data: "v1", stale: false, ageMs: 19_999 });
    expect(calls()).toBe(1);

    clock.advance(1); // 20 s exatos: venceu
    const c = await cache.load("departures-1", SHORT, loaderOf("v2"));
    expect(c).toMatchObject({ data: "v2", stale: false, ageMs: 0 });
    expect(calls()).toBe(2);
  });

  it("cache longo (24 h): vale por um dia e depois busca de novo", async () => {
    const { clock, cache, loaderOf, calls } = setup();
    const LONG = 24 * 60 * 60 * 1000;

    await cache.load("routes", LONG, loaderOf("r1"));
    clock.advance(LONG - 1);
    expect((await cache.load("routes", LONG, loaderOf("r2"))).data).toBe("r1");
    expect(calls()).toBe(1);

    clock.advance(1);
    expect((await cache.load("routes", LONG, loaderOf("r2"))).data).toBe("r2");
    expect(calls()).toBe(2);
  });

  it("chaves diferentes não se misturam", async () => {
    const { cache, loaderOf, calls } = setup();
    await cache.load("departures-1", 1000, loaderOf("a"));
    const b = await cache.load("departures-2", 1000, loaderOf("b"));
    expect(b.data).toBe("b");
    expect(calls()).toBe(2);
  });

  it("pedidos iguais simultâneos viram uma ida só à fonte", async () => {
    const { cache } = setup();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = async () => {
      calls++;
      await gate;
      return "dado";
    };

    const pending = [
      cache.load("departures-9", 1000, slow),
      cache.load("departures-9", 1000, slow),
      cache.load("departures-9", 1000, slow),
    ];
    release();
    const results = await Promise.all(pending);

    expect(calls).toBe(1);
    expect(results.map((r) => r.data)).toEqual(["dado", "dado", "dado"]);
  });

  it("depois que a ida termina, um novo pedido vencido busca de novo", async () => {
    const { clock, cache, loaderOf, calls } = setup();
    await cache.load("k", 10, loaderOf("a"));
    clock.advance(10);
    await cache.load("k", 10, loaderOf("b"));
    expect(calls()).toBe(2);
  });

  it("base fora do ar com dado guardado: devolve o velho marcado com a idade", async () => {
    const { clock, cache, loaderOf } = setup();
    await cache.load("departures-1", 20_000, loaderOf("bom"));
    clock.advance(95_000);

    const down = async (): Promise<string> => {
      throw new MobilibusError("timeout", "departures", "sem resposta");
    };
    const result = await cache.load("departures-1", 20_000, down);

    expect(result).toEqual({ data: "bom", fetchedAt: 1_000_000, ageMs: 95_000, stale: true });
  });

  it("base fora do ar sem nada guardado: propaga o erro tipado", async () => {
    const { cache } = setup();
    const down = async (): Promise<string> => {
      throw new MobilibusError("http", "departures", "HTTP 503", { status: 503 });
    };
    await expect(cache.load("departures-1", 20_000, down)).rejects.toMatchObject({
      kind: "http",
      status: 503,
    });
  });

  it("falha não apaga o dado guardado: quando a base volta, atualiza", async () => {
    const { clock, cache, loaderOf } = setup();
    await cache.load("k", 10, loaderOf("v1"));
    clock.advance(50);
    const fail = async (): Promise<string> => {
      throw new Error("caiu");
    };
    expect((await cache.load("k", 10, fail)).stale).toBe(true);
    expect(await cache.load("k", 10, loaderOf("v2"))).toMatchObject({ data: "v2", stale: false });
  });
});
