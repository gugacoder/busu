import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { createBoundedStore } from "../src/cache/bounded-store.ts";
import type { GeocodeErrorResponse, GeocodeResponse } from "../src/geocode/contract.ts";
import { parseGeocodeQuery } from "../src/geocode/route.ts";
import { MAX_RETENTION_MS } from "../src/source/photon/config.ts";
import { PhotonError } from "../src/source/photon/errors.ts";
import { createPhotonHttp } from "../src/source/photon/http-client.ts";
import { mapPhotonSearch } from "../src/source/photon/mappers.ts";
import { createPhotonGeocoder } from "../src/source/photon/source.ts";
import { createFakeClock, createFakeFetch, jsonResponse } from "./helpers.ts";

// respostas REAIS do Photon (photon.komoot.io), gravadas em 29/11/2026 com a mesma URL que o adaptador monta (limit=30)
const FIXTURES = fileURLToPath(new URL("./fixtures/photon/", import.meta.url));
const fixture = (name: string): unknown => JSON.parse(readFileSync(FIXTURES + name, "utf8"));
// duas ruas de mesmo nome em bairros diferentes; nesta fixture o nome, o bairro, o CEP e a posição foram trocados por fictícios
const RUA_DO_EXEMPLO = fixture("rua-do-exemplo.json");
const RUA_HALFELD = fixture("rua-halfeld.json");
const RODOVIARIA = fixture("rodoviaria.json");
const NOTHING = { type: "FeatureCollection", features: [] };

/** Um Photon de mentira que responde pelo texto buscado. Nunca toca a rede. */
function fakePhoton(answers: Record<string, unknown>) {
  return createFakeFetch((url) => {
    const q = url.searchParams.get("q") ?? "";
    return q in answers ? jsonResponse(answers[q]) : jsonResponse(NOTHING);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("por quanto tempo a busca fica guardada", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("some da memória em 1 hora, mesmo sem outra busca; gravar de novo recomeça o prazo", async () => {
    vi.useFakeTimers();
    const store = createBoundedStore(2, { maxAgeMs: MAX_RETENTION_MS });
    await store.set("a", { value: 1, storedAt: 0 });
    await vi.advanceTimersByTimeAsync(MAX_RETENTION_MS / 2);
    await store.set("b", { value: 2, storedAt: 0 });
    await store.set("b", { value: 3, storedAt: 0 });
    await vi.advanceTimersByTimeAsync(MAX_RETENTION_MS / 2 - 1);
    expect(store.size).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect([store.size, await store.get("a")]).toEqual([1, undefined]);
    await vi.advanceTimersByTimeAsync(MAX_RETENTION_MS / 2);
    expect(store.size).toBe(0);
    expect(MAX_RETENTION_MS).toBe(60 * 60_000); // o aviso de privacidade diz 1 hora
    // o que sai pelo limite de quantidade leva o temporizador junto
    for (const key of ["a", "b", "c"]) await store.set(key, { value: key, storedAt: 0 });
    expect(vi.getTimerCount()).toBe(2);
  });

  it("com a fonte falhando, usa a busca vencida só até 1 hora", async () => {
    vi.useFakeTimers();
    let fail = false;
    const geocoder = createPhotonGeocoder({
      http: {
        search: async () => {
          if (fail) throw new PhotonError("http", "fora do ar");
          return RUA_HALFELD as never;
        },
      },
    });
    const fresh = await geocoder.search("Rua Halfeld");
    expect(fresh.length).toBeGreaterThan(0);
    fail = true;
    await vi.advanceTimersByTimeAsync(MAX_RETENTION_MS - 1);
    expect(await geocoder.search("Rua Halfeld")).toEqual(fresh);
    await vi.advanceTimersByTimeAsync(1);
    await expect(geocoder.search("Rua Halfeld")).rejects.toBeInstanceOf(PhotonError);
  });
});

describe("cliente HTTP do Photon", () => {
  it("monta a URL presa a Juiz de Fora e manda um User-Agent genérico, sem nada da pessoa", async () => {
    const { fetch, calls } = createFakeFetch(() => jsonResponse(NOTHING));
    const clock = createFakeClock();
    const http = createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep });

    await http.search("Rua Halfeld");

    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://photon.komoot.io/api/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "Rua Halfeld",
      lat: "-21.76",
      lon: "-43.35",
      limit: "30",
      bbox: "-43.6,-21.95,-43.15,-21.55",
    });
    expect(calls[0]!.headers).toEqual({
      "User-Agent": "busu/0.1 (app de horarios de onibus; 1 chamada por vez)",
      Accept: "application/json",
    });
  });

  it("faz uma chamada por vez, na ordem, com a pausa mínima (padrão 250 ms)", async () => {
    const clock = createFakeClock();
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const startTimes: number[] = [];
    const { fetch } = createFakeFetch(async (url) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      startTimes.push(clock.now());
      log.push(url.searchParams.get("q") ?? "?");
      await Promise.resolve();
      clock.advance(200);
      running--;
      return jsonResponse(NOTHING);
    });
    const http = createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep });

    await Promise.all([http.search("um"), http.search("dois"), http.search("tres")]);

    expect(log).toEqual(["um", "dois", "tres"]);
    expect(maxRunning).toBe(1);
    const [t1, t2, t3] = startTimes as [number, number, number];
    expect(t2 - t1).toBe(200 + 250);
    expect(t3 - t2).toBe(200 + 250);
  });

  it("uma chamada que falha não trava a fila", async () => {
    const clock = createFakeClock();
    let n = 0;
    const { fetch } = createFakeFetch(() => (++n === 1 ? jsonResponse({}, 500) : jsonResponse(NOTHING)));
    const http = createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep });
    const first = http.search("um");
    const second = http.search("dois");
    await expect(first).rejects.toMatchObject({ kind: "http", status: 500 });
    await expect(second).resolves.toEqual(NOTHING);
  });

  it("falha de rede, resposta que não é JSON e tempo estourado viram erros tipados", async () => {
    const down = createPhotonHttp({
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(down.search("abc")).rejects.toMatchObject({ kind: "network" });

    const html = createPhotonHttp({ fetch: async () => new Response("<html>502</html>", { status: 200 }) });
    await expect(html.search("abc")).rejects.toMatchObject({ kind: "invalid-response" });

    const hang = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const slow = createPhotonHttp({ fetch: hang, timeoutMs: 20 });
    const error = await slow.search("abc").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PhotonError);
    expect(error).toMatchObject({ kind: "timeout" });
  });
});

describe("do Photon para o nosso contrato (respostas reais)", () => {
  it("'Rua do Exemplo': uma sugestão por rua, e o bairro é o que separa as de mesmo nome", () => {
    expect(mapPhotonSearch(RUA_DO_EXEMPLO)).toEqual([
      // dois trechos que se tocam, no Outro Bairro, viram uma sugestão só
      { kind: "street", title: "Rua do Exemplo", subtitle: "rua · Outro Bairro", lat: -21.813994, lng: -43.348804 },
      { kind: "street", title: "Rua do Exemplo", subtitle: "rua · Bairro Exemplo", lat: -21.639758, lng: -43.26857 },
      { kind: "street", title: "Estrada União e Indústria - LMG-874", subtitle: "estrada · Graminha", lat: -21.791515, lng: -43.305465 },
    ]);
  });

  it("'Rua Halfeld': os 15 trechos viram uma rua, com os bairros por onde passa e a coordenada do trecho do meio", () => {
    const raw = (RUA_HALFELD as { features: { properties: { name: string } }[] }).features;
    expect(raw).toHaveLength(26);
    expect(raw.filter((f) => f.properties.name === "Rua Halfeld")).toHaveLength(15);
    const found = mapPhotonSearch(RUA_HALFELD);
    // "Centro" e "centro" são o mesmo bairro: vale a grafia que mais aparece
    expect(found[0]).toEqual({ kind: "street", title: "Rua Halfeld", subtitle: "rua · Centro e Jardim Paineiras", lat: -21.761348, lng: -43.349607 });
    expect(found.filter((p) => p.title === "Rua Halfeld")).toHaveLength(1);
    // depois dela vêm as outras ruas e os lugares com "Halfeld" no nome, cada um com o seu bairro
    expect(found.map((p) => `${p.title} | ${p.subtitle}`).slice(1, 9)).toEqual([
      "Rua Bertha Halfeld Paleta | rua · Jardim Natal e Francisco Bernardino",
      "Rua Regina Ladeira Halfeld | rua · Nossa Senhora de Lourdes",
      "Rua Altivo Halfeld | rua · Vila Ideal",
      "Rua Vereador Inácio Halfeld | rua · Benfica",
      "Rua Coronel Sebastião Halfeld | rua · Remonta",
      "Rua Cléa Gervason Halfeld | rua · Santa Cruz",
      "Anexo Ignácio Halfeld | prefeitura · Rua Halfeld, 955 · Centro",
      "Escola Estadual Ali Halfeld | escola · Rua João Surerus Júnior · Nossa Senhora de Lourdes",
    ]);
    expect(found).toHaveLength(10);
  });

  it("'rodoviária': lugar com nome diz o tipo e onde fica; o que é de outra cidade fica de fora", () => {
    const found = mapPhotonSearch(RODOVIARIA);
    expect(found[0]).toEqual({
      kind: "place",
      title: "Rodoviária de Juiz de Fora - Miguel Mansur",
      // a rua dela só repete o nome ("Acesso Rodoviária…"): não entra
      subtitle: "terminal de ônibus · São Dimas",
      lat: -21.738816,
      lng: -43.374927,
    });
    expect(found.find((p) => p.title === "Estação Rodoviária Intermunicipal")?.subtitle).toBe("terminal de ônibus · Rua Raul Soares · Centro");
    // a "Rodoviaria" de Coronel Pacheco veio na resposta (está dentro da caixa) e não passa
    const raw = (RODOVIARIA as { features: { properties: { name: string; city: string } }[] }).features;
    expect(raw.some((f) => f.properties.city === "Coronel Pacheco")).toBe(true);
    expect(found.some((p) => p.title === "Rodoviaria")).toBe(false);
    expect(found).toHaveLength(8);
    expect(found.every((p) => p.subtitle !== "" && Number.isFinite(p.lat) && Number.isFinite(p.lng))).toBe(true);
  });

  it("endereço com número, bairro, e o que não serve (a cidade inteira, resultado sem coordenada)", () => {
    const feature = (properties: Record<string, unknown>, coordinates: unknown = [-43.35, -21.76]) => ({
      type: "Feature",
      properties: { city: "Juiz de Fora", ...properties },
      geometry: { type: "Point", coordinates },
    });
    const raw = {
      type: "FeatureCollection",
      features: [
        feature({ type: "house", street: "Rua São João", housenumber: "120", district: "Centro" }),
        feature({ type: "district", osm_key: "place", osm_value: "suburb", name: "Benfica" }),
        feature({ type: "city", osm_key: "place", osm_value: "city", name: "Juiz de Fora" }),
        feature({ type: "street", name: "Rua Sem Lugar" }, ["x", "y"]),
        feature({ type: "street", name: "Rua de Fora", city: "Matias Barbosa" }),
        feature({ type: "street", name: "Rua Longe" }, [-42.0, -21.76]),
        // zona rural: sem cidade, vale o município
        feature({ type: "street", name: "Estrada do Sertão", city: undefined, county: "Juiz de Fora" }),
        { type: "Feature" },
      ],
    };
    expect(mapPhotonSearch(raw)).toEqual([
      { kind: "address", title: "Rua São João, 120", subtitle: "endereço · Centro", lat: -21.76, lng: -43.35 },
      { kind: "neighborhood", title: "Benfica", subtitle: "bairro", lat: -21.76, lng: -43.35 },
      { kind: "street", title: "Estrada do Sertão", subtitle: "estrada", lat: -21.76, lng: -43.35 },
    ]);
  });

  it("nada achado é uma lista vazia; corpo que não é o esperado é erro tipado", () => {
    expect(mapPhotonSearch(NOTHING)).toEqual([]);
    for (const bad of [null, "texto", {}, { features: "não é lista" }]) {
      expect(() => mapPhotonSearch(bad)).toThrow(PhotonError);
    }
  });
});

describe("o geocodificador: cache em memória de alguns minutos", () => {
  it("a mesma busca (sem ligar para caixa, acento ou espaço) vai ao Photon uma vez só em 10 minutos", async () => {
    const { fetch, calls } = fakePhoton({ "Rua Halfeld": RUA_HALFELD });
    const clock = createFakeClock();
    const geocoder = createPhotonGeocoder({ http: createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep }), now: clock.now });

    expect(await geocoder.search("Rua Halfeld")).toHaveLength(10);
    expect(await geocoder.search("  rua   halfeld ")).toHaveLength(10);
    expect(calls).toHaveLength(1);

    clock.advance(9 * 60 * 1000);
    await geocoder.search("RUA HALFELD");
    expect(calls).toHaveLength(1);
    clock.advance(2 * 60 * 1000);
    await geocoder.search("Rua Halfeld");
    expect(calls).toHaveLength(2);
  });

  it("o serviço caiu: quem já tinha resposta guardada fica com ela; quem não tinha recebe o erro", async () => {
    let up = true;
    const { fetch } = createFakeFetch(() => (up ? jsonResponse(RUA_DO_EXEMPLO) : jsonResponse({}, 503)));
    const clock = createFakeClock();
    const geocoder = createPhotonGeocoder({ http: createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep }), now: clock.now });
    await geocoder.search("Rua do Exemplo");
    up = false;
    clock.advance(11 * 60 * 1000);
    expect(await geocoder.search("Rua do Exemplo")).toHaveLength(3);
    await expect(geocoder.search("outra rua")).rejects.toMatchObject({ kind: "http", status: 503 });
  });

  it("a memória tem teto: passando dele, sai a busca mais antiga", async () => {
    const { fetch, calls } = fakePhoton({});
    const clock = createFakeClock();
    const geocoder = createPhotonGeocoder({ http: createPhotonHttp({ fetch, now: clock.now, sleep: clock.sleep }), now: clock.now, maxEntries: 2 });
    await geocoder.search("aaa");
    await geocoder.search("bbb");
    await geocoder.search("ccc"); // empurra "aaa" para fora
    await geocoder.search("bbb");
    expect(calls).toHaveLength(3);
    await geocoder.search("aaa");
    expect(calls).toHaveLength(4);
  });
});

describe("GET /api/geocode", () => {
  function appWith(answers: Record<string, unknown>) {
    const photon = fakePhoton(answers);
    const clock = createFakeClock();
    const geocoder = createPhotonGeocoder({ http: createPhotonHttp({ fetch: photon.fetch, now: clock.now, sleep: clock.sleep }), now: clock.now });
    return { app: createApp({ geocoder }), calls: photon.calls };
  }
  async function get<T>(app: ReturnType<typeof createApp>, path: string): Promise<{ status: number; body: T }> {
    const res = await app.request(path);
    return { status: res.status, body: (await res.json()) as T };
  }

  it("devolve as sugestões normalizadas, com o bairro na linha de baixo", async () => {
    const { app, calls } = appWith({ "Rua do Exemplo": RUA_DO_EXEMPLO });
    const { status, body } = await get<GeocodeResponse>(app, "/api/geocode?q=Rua%20do%20Exemplo");
    expect(status).toBe(200);
    expect(body.query).toBe("Rua do Exemplo");
    expect(body.results.map((r) => `${r.title} | ${r.subtitle}`)).toEqual([
      "Rua do Exemplo | rua · Outro Bairro",
      "Rua do Exemplo | rua · Bairro Exemplo",
      "Estrada União e Indústria - LMG-874 | estrada · Graminha",
    ]);
    expect(body.results[1]).toEqual({ kind: "street", title: "Rua do Exemplo", subtitle: "rua · Bairro Exemplo", lat: -21.639758, lng: -43.26857 });
    // para fora só vai o texto digitado
    expect(new URL(calls[0]!.url).searchParams.get("q")).toBe("Rua do Exemplo");
  });

  it("`limit` corta a lista (padrão 8, no máximo 10)", async () => {
    const { app } = appWith({ rodoviária: RODOVIARIA });
    const all = await get<GeocodeResponse>(app, "/api/geocode?q=rodovi%C3%A1ria");
    expect(all.body.results).toHaveLength(8);
    const two = await get<GeocodeResponse>(app, "/api/geocode?q=rodovi%C3%A1ria&limit=2");
    expect(two.body.results.map((r) => r.title)).toEqual([
      "Rodoviária de Juiz de Fora - Miguel Mansur",
      "Acesso Rodoviária de Juiz de Fora - Miguel Mansur",
    ]);
  });

  it("nada achado: 200 com a lista vazia", async () => {
    const { app } = appWith({});
    const { status, body } = await get<GeocodeResponse>(app, "/api/geocode?q=zzzzzz");
    expect(status).toBe(200);
    expect(body).toEqual({ query: "zzzzzz", results: [] });
  });

  it("pedido malfeito: 400 com a mensagem, sem ir ao Photon", async () => {
    const { app, calls } = appWith({});
    for (const [path, text] of [
      ["/api/geocode", "Digite pelo menos 3 letras"],
      ["/api/geocode?q=ab", "Digite pelo menos 3 letras"],
      ["/api/geocode?q=%20a%20-%20b%20", "Digite pelo menos 3 letras"],
      ["/api/geocode?q=" + "a".repeat(81), "no máximo 80 caracteres"],
      ["/api/geocode?q=halfeld&limit=0", '"limit" deve ser um número inteiro de 1 a 10'],
      ["/api/geocode?q=halfeld&limit=11", '"limit" deve ser um número inteiro de 1 a 10'],
      ["/api/geocode?q=halfeld&limit=abc", '"limit" deve ser um número inteiro de 1 a 10'],
    ] as const) {
      const { status, body } = await get<GeocodeErrorResponse>(app, path);
      expect(status, path).toBe(400);
      expect(body.error, path).toContain(text);
    }
    expect(calls).toEqual([]);
    expect(parseGeocodeQuery({ q: "  Rua   Halfeld ", limit: "5" })).toEqual({ ok: true, value: { q: "Rua Halfeld", limit: 5 } });
  });

  it("o serviço de endereços falhou: 502; demorou demais: 504; servidor sem ele: 503", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = (kind: "http" | "timeout") =>
      createApp({
        geocoder: {
          search: async () => {
            throw new PhotonError(kind, kind === "http" ? "HTTP 500" : "sem resposta em 8000 ms");
          },
        },
      });
    const bad = await get<GeocodeErrorResponse>(failing("http"), "/api/geocode?q=halfeld");
    expect(bad.status).toBe(502);
    expect(bad.body.error).toBe("O serviço de endereços não respondeu.");
    expect(warn).toHaveBeenCalledTimes(1);
    const slow = await get<GeocodeErrorResponse>(failing("timeout"), "/api/geocode?q=halfeld");
    expect(slow.status).toBe(504);
    expect(slow.body.error).toBe("O serviço de endereços demorou demais para responder.");
    const none = await get<GeocodeErrorResponse>(createApp(), "/api/geocode?q=halfeld");
    expect(none.status).toBe(503);
  });
});
