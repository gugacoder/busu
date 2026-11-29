import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCachedLoader } from "../src/cache/cached-loader.ts";
import { createDiskStore } from "../src/cache/disk-store.ts";

// Pasta de teste dentro do projeto (ignorada pelo git); os arquivos são sobrescritos a cada rodada.
const DIR = fileURLToPath(new URL("../.cache-test/disk-store/", import.meta.url));

describe("cache em disco", () => {
  it("guarda e lê de volta, inclusive de uma instância nova", async () => {
    const key = "departures-28325262";
    await createDiskStore(DIR).set(key, { value: { stopName: "Ponto", n: [1, 2] }, storedAt: 123 });

    const read = await createDiskStore(DIR).get(key);
    expect(read).toEqual({ value: { stopName: "Ponto", n: [1, 2] }, storedAt: 123 });
  });

  it("chave que nunca foi gravada devolve undefined", async () => {
    expect(await createDiskStore(DIR).get("nunca-gravada")).toBeUndefined();
  });

  it("chaves com caracteres estranhos não escapam da pasta", async () => {
    const store = createDiskStore(DIR);
    await store.set("../fuga/x", { value: 1, storedAt: 1 });
    expect(await store.get("../fuga/x")).toEqual({ value: 1, storedAt: 1 });
  });

  it("serve de reserva para o cache quando a base falha", async () => {
    const store = createDiskStore(DIR);
    await store.set("routes", { value: ["dado do disco"], storedAt: 1_000 });
    const cache = createCachedLoader({ store, now: () => 5_000 });

    const result = await cache.load("routes", 100, async () => {
      throw new Error("base fora do ar");
    });
    expect(result).toEqual({
      data: ["dado do disco"],
      fetchedAt: 1_000,
      ageMs: 4_000,
      stale: true,
    });
  });
});
