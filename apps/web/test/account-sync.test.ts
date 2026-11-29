import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_META_KEY,
  clearLocalAccount,
  flushAccount,
  hasPendingChanges,
  mergeAccount,
  PUSH_DELAY_MS,
  readAccountMeta,
  readLocalAccount,
  startAccountSync,
  syncAccount,
} from "../src/account/sync.ts";
import { saveLastResult } from "../src/api/journeys.ts";
import { sessionStore } from "../src/auth/session.ts";
import { readJourneys, type SavedJourney, saveJourneys } from "../src/journeys/saved.ts";
import { readSavedPlaces, savePlace } from "../src/places/saved-places.ts";
import { readTheme, setTheme, THEME_KEY } from "../src/theme/theme.ts";
import { fakeAccountServer } from "./fake-account-server.ts";

const EMAIL = "teste@example.com";

const journey = (id: string, nickname: string, lat = -21.76): SavedJourney => ({
  id,
  nickname,
  origin: { name: "Rua do Exemplo, 100", lat, lng: -43.35, stopIds: [] },
  destination: { name: "Centro", lat: -21.75, lng: -43.34 },
  destinationRadiusM: 300,
  myLines: [],
  originRadiusM: 250,
});
const place = (name: string, lat = -21.7) => ({ name, lat, lng: -43.3 });

let stop: (() => void) | null = null;
beforeEach(() => {
  sessionStore.set({ status: "in", email: EMAIL, offline: false });
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStore.set({ status: "loading" });
});

describe("primeiro login neste aparelho: o que está no localStorage sobe para a conta", () => {
  it("conta vazia recebe trajetos, lugares e tema do aparelho", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    setTheme("dark");
    const server = fakeAccountServer({ session: true });

    expect(await syncAccount(EMAIL)).toEqual({ ok: true });

    expect(server.puts).toHaveLength(1);
    expect(server.puts[0]).toMatchObject({ baseRev: 0, journeys: [journey("j1", "Descendo")], places: [place("Casa")], theme: "dark" });
    expect(server.account.rev).toBe(1);
    // o aparelho continua com tudo, agora marcado como cópia desta conta
    expect(readJourneys()).toEqual([journey("j1", "Descendo")]);
    expect(readSavedPlaces()).toEqual([place("Casa")]);
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 1, dirty: false });
  });

  it("junta com o que a conta já tem, sem duplicar", async () => {
    saveJourneys([
      journey("j1", "Descendo"), // mesmo id do que está na conta
      journey("local-2", "subindo"), // outro id, mas o mesmo trajeto (apelido e lugares) de "j2"
      journey("j3", "Feira", -21.8), // só do aparelho
    ]);
    savePlace("casa", { lat: -21.9, lng: -43.3 }); // mesmo nome de "Casa" da conta
    savePlace("Trabalho", { lat: -21.7, lng: -43.3 });
    const server = fakeAccountServer({
      session: true,
      account: { rev: 4, journeys: [journey("j1", "Descendo"), journey("j2", "Subindo")], places: [place("Casa")], theme: "light" },
    });

    await syncAccount(EMAIL);

    const ids = (server.account.journeys as SavedJourney[]).map((j) => j.id);
    expect(ids).toEqual(["j1", "j2", "j3"]);
    expect(server.account.places).toEqual([place("Casa"), place("Trabalho")]);
    expect(server.account.theme).toBe("light"); // o tema da conta vence o do aparelho
    expect(readJourneys().map((j) => j.id)).toEqual(["j1", "j2", "j3"]);
    expect(readSavedPlaces()).toEqual([place("Casa"), place("Trabalho")]);
    expect(readTheme()).toBe("light");
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 5, dirty: false });
  });

  it("aparelho vazio só recebe: nenhuma gravação no servidor", async () => {
    const server = fakeAccountServer({
      session: true,
      account: { rev: 2, journeys: [journey("j1", "Descendo")], places: [place("Casa")], theme: "dark" },
    });
    await syncAccount(EMAIL);
    expect(server.puts).toHaveLength(0);
    expect(readJourneys()).toHaveLength(1);
    expect(readSavedPlaces()).toEqual([place("Casa")]);
    expect(readTheme()).toBe("dark");
  });

  it("se a gravação falha, o local fica intacto e a subida é tentada de novo depois", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    const server = fakeAccountServer({ session: true });
    server.beforePut = () => {
      server.offline = true;
    };
    // o GET passa; o PUT cai (a rede some no meio)
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PUT") throw new TypeError("fetch failed");
      return original(input, init);
    });

    expect(await syncAccount(EMAIL)).toEqual({ ok: false, reason: "network" });
    expect(readJourneys()).toEqual([journey("j1", "Descendo")]);
    expect(readSavedPlaces()).toEqual([place("Casa")]);
    expect(localStorage.getItem(ACCOUNT_META_KEY)).toBeNull(); // ainda não é "cópia da conta"
    expect(server.account.rev).toBe(0);

    vi.mocked(fetch).mockImplementation(original);
    expect(await syncAccount(EMAIL)).toEqual({ ok: true });
    expect(server.account.journeys).toEqual([journey("j1", "Descendo")]);
    expect(readAccountMeta()).toMatchObject({ rev: 1, dirty: false });
  });
});

describe("depois do primeiro login: o servidor é a verdade", () => {
  it("ao abrir, o aparelho fica igual à conta (inclusive o que outro aparelho apagou)", async () => {
    saveJourneys([journey("j1", "Descendo"), journey("j2", "Subindo")]);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 3, dirty: false }));
    const server = fakeAccountServer({ session: true, account: { rev: 5, journeys: [journey("j2", "Subindo")], places: [place("Casa")], theme: null } });

    await syncAccount(EMAIL);

    expect(server.puts).toHaveLength(0);
    expect(readJourneys().map((j) => j.id)).toEqual(["j2"]);
    expect(readSavedPlaces()).toEqual([place("Casa")]);
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 5, dirty: false });
  });

  it("mudança local sobe sozinha, depois de uma pequena espera", async () => {
    const server = fakeAccountServer({ session: true });
    await syncAccount(EMAIL);
    stop = startAccountSync(EMAIL);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    saveJourneys([journey("j1", "Descendo")]);
    setTheme("dark");
    expect(hasPendingChanges()).toBe(true);
    expect(readAccountMeta()?.dirty).toBe(true);
    expect(server.puts).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS);
    await vi.waitFor(() => expect(server.puts).toHaveLength(1)); // três mudanças, um envio só

    expect(server.account).toMatchObject({ rev: 1, journeys: [journey("j1", "Descendo")], places: [place("Casa")], theme: "dark" });
    await vi.waitFor(() => expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 1, dirty: false }));
  });

  it("apagar no aparelho apaga na conta (não volta na fusão)", async () => {
    const server = fakeAccountServer({ session: true, account: { rev: 1, journeys: [], places: [place("Casa"), place("Trabalho")], theme: null } });
    await syncAccount(EMAIL);
    stop = startAccountSync(EMAIL);
    const { removeSavedPlace } = await import("../src/places/saved-places.ts");
    removeSavedPlace("Casa");
    expect(await flushAccount()).toEqual({ ok: true });
    expect(server.account.places).toEqual([place("Trabalho")]);
  });

  it("sem rede: a mudança fica no aparelho, marcada; sobe quando a rede volta", async () => {
    const server = fakeAccountServer({ session: true });
    await syncAccount(EMAIL);
    stop = startAccountSync(EMAIL);
    server.offline = true;

    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    expect(await flushAccount()).toEqual({ ok: false, reason: "network" });
    expect(readSavedPlaces()).toEqual([place("Casa")]);
    expect(readAccountMeta()?.dirty).toBe(true);

    server.offline = false;
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(server.account.places).toEqual([place("Casa")]));
    await vi.waitFor(() => expect(readAccountMeta()?.dirty).toBe(false));
  });

  it("outro aparelho gravou no meio (409): junta e tenta de novo, sem perder nenhum lado", async () => {
    const server = fakeAccountServer({ session: true });
    await syncAccount(EMAIL);
    stop = startAccountSync(EMAIL);
    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    let once = true;
    server.beforePut = () => {
      if (!once) return;
      once = false;
      server.account = { rev: 7, journeys: [journey("j9", "Feira")], places: [place("Trabalho")], theme: null };
    };

    expect(await flushAccount()).toEqual({ ok: true });

    expect(server.puts).toHaveLength(2);
    expect(server.account.places).toEqual([place("Trabalho"), place("Casa")]);
    expect((server.account.journeys as SavedJourney[]).map((j) => j.id)).toEqual(["j9"]);
    expect(readJourneys().map((j) => j.id)).toEqual(["j9"]);
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 8, dirty: false });
  });

  it("outra conta entra no mesmo aparelho: o que era da anterior não vai para ela", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    savePlace("Casa", { lat: -21.7, lng: -43.3 });
    saveLastResult("j1", { generatedAt: "x" } as never, 1);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: "outra@example.com", rev: 3, dirty: false }));
    const server = fakeAccountServer({ session: true, account: { rev: 1, journeys: [], places: [place("Trabalho")], theme: null } });

    await syncAccount(EMAIL);

    expect(server.puts).toHaveLength(0);
    expect(readJourneys()).toEqual([]);
    expect(readSavedPlaces()).toEqual([place("Trabalho")]);
    expect(localStorage.getItem("busu:ultimo:j1")).toBeNull();
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 1, dirty: false });
  });

  it("sessão vencida durante a sincronização leva à tela de entrada, sem mexer no local", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    fakeAccountServer({ session: false });
    expect(await syncAccount(EMAIL)).toEqual({ ok: false, reason: "unauthorized" });
    expect(sessionStore.get()).toEqual({ status: "out", expired: true });
    expect(readJourneys()).toHaveLength(1);
  });
});

describe("peças", () => {
  it("mergeAccount: a conta vem primeiro e vence no empate", () => {
    const merged = mergeAccount(
      { journeys: [journey("a", "Ida")], places: [place("Casa", 1)], theme: null },
      { journeys: [journey("a", "Ida mudada"), journey("b", "Volta", -21.9)], places: [place("CASA", 2), place("Feira")], theme: "dark" },
    );
    expect(merged.journeys.map((j) => `${j.id}:${j.nickname}`)).toEqual(["a:Ida", "b:Volta"]);
    expect(merged.places).toEqual([place("Casa", 1), place("Feira")]);
    expect(merged.theme).toBe("dark"); // a conta ainda não tinha tema
  });

  it("tema nunca escolhido não sobe como escolha", () => {
    expect(readLocalAccount().theme).toBeNull();
    localStorage.setItem(THEME_KEY, "auto");
    expect(readLocalAccount().theme).toBe("auto");
  });

  it("clearLocalAccount apaga o que é da conta e deixa o tema", () => {
    saveJourneys([journey("j1", "Descendo")]);
    savePlace("Casa", { lat: 1, lng: 2 });
    saveLastResult("j1", { generatedAt: "x" } as never, 1);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 1, dirty: false }));
    setTheme("dark");
    clearLocalAccount();
    expect(readJourneys()).toEqual([]);
    expect(readSavedPlaces()).toEqual([]);
    expect(readAccountMeta()).toBeNull();
    expect(Object.keys(localStorage)).toEqual([THEME_KEY]);
  });
});
