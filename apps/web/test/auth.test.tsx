import { act, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_META_KEY, readAccountMeta, stopAccountSync } from "../src/account/sync.ts";
import { getJson } from "../src/api/places.ts";
import { App } from "../src/app.tsx";
import { AuthGate } from "../src/auth/Gate.tsx";
import { waitText } from "../src/auth/Login.tsx";
import { CONTACT_EMAIL } from "../src/auth/Privacy.tsx";
import { sessionStore } from "../src/auth/session.ts";
import { readJourneys, type SavedJourney, saveJourneys } from "../src/journeys/saved.ts";
import { readSavedPlaces, savePlace } from "../src/places/saved-places.ts";
import { navigate } from "../src/router/router.tsx";
import { fakeAccountServer } from "./fake-account-server.ts";

const EMAIL = "teste@example.com";

const journey = (id: string, nickname: string): SavedJourney => ({
  id,
  nickname,
  origin: { name: "Rua do Exemplo, 100", lat: -21.76, lng: -43.35, stopIds: [] },
  destination: { name: "Centro", lat: -21.75, lng: -43.34 },
  destinationRadiusM: 300,
  myLines: [],
  originRadiusM: 250,
});

afterEach(() => {
  stopAccountSync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStore.set({ status: "loading" });
});

/** Uma tela qualquer com algo digitado, no lugar do app, para ver o que a guarda faz com ela. */
function Draft() {
  const [text, setText] = useState("");
  return <input aria-label="Rascunho" value={text} onInput={(e) => setText(e.currentTarget.value)} />;
}

const emailBox = () => screen.getByLabelText("E-mail") as HTMLInputElement;
const codeBox = () => screen.getByLabelText("Código") as HTMLInputElement;

/** Espera um instante dentro de `act`: o que mudar na tela nesse meio já sai com os efeitos ligados. */
const settle = (ms = 30) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

async function typeEmailAndSend(email = EMAIL) {
  fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: email } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await screen.findByRole("heading", { name: "Digite o código" });
}

describe("tela de entrada", () => {
  it("sem sessão: pede o e-mail, com o logo, e não mostra o app", async () => {
    fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Principal" })).toBeNull();
    expect(emailBox().type).toBe("email");
    expect(emailBox().getAttribute("autocomplete")).toBe("email");
    const logos = Array.from(document.querySelectorAll(".login-logo img")).map((i) => i.getAttribute("src"));
    expect(logos).toEqual(["/logo-v-light.svg", "/logo-v-dark.svg"]);
  });

  it("e-mail que não é e-mail: avisa e não chama o servidor", async () => {
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: "sem-arroba" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    expect(screen.getByRole("alert").textContent).toMatch(/e-mail válido/);
    expect(server.count("POST /api/auth/request")).toBe(0);
  });

  it("o fluxo inteiro: e-mail, código errado, código certo, app aberto", async () => {
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    await typeEmailAndSend("  Teste@Example.com ");
    expect(server.count("POST /api/auth/request")).toBe(1);
    expect(screen.getByText(EMAIL)).toBeTruthy();

    // o campo do código: teclado numérico e preenchimento automático do código recebido
    expect(codeBox().getAttribute("inputmode")).toBe("numeric");
    expect(codeBox().getAttribute("autocomplete")).toBe("one-time-code");
    expect(codeBox().maxLength).toBe(6);

    // incompleto: avisa sem chamar
    fireEvent.input(codeBox(), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(screen.getByRole("alert").textContent).toMatch(/6 números/);
    expect(server.count("POST /api/auth/verify")).toBe(0);

    // errado: a mensagem do servidor, e o campo limpo para tentar de novo
    fireEvent.input(codeBox(), { target: { value: "000000" } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/incorreto ou vencido/);
    expect(codeBox().value).toBe("");
    expect(screen.queryByRole("navigation", { name: "Principal" })).toBeNull();

    // certo: entra sozinho ao completar os 6 números
    fireEvent.input(codeBox(), { target: { value: "123 456" } });
    expect(await screen.findByRole("navigation", { name: "Principal" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Digite o código" })).toBeNull();
    expect(sessionStore.get()).toEqual({ status: "in", email: EMAIL, offline: false });
  });

  it("só números entram no campo do código", async () => {
    fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    await typeEmailAndSend();
    fireEvent.input(codeBox(), { target: { value: "1a2b" } });
    expect(codeBox().value).toBe("12");
  });

  it("reenviar espera 60 s; depois pede um código novo", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    await typeEmailAndSend();
    const resend = () => screen.getByRole("button", { name: /Reenviar código/ }) as HTMLButtonElement;
    expect(resend().disabled).toBe(true);
    expect(resend().textContent).toMatch(/em 60 s/);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(resend().textContent).toMatch(/em 30 s/);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(resend().disabled).toBe(false);

    fireEvent.click(resend());
    await screen.findByText(/código novo/);
    expect(server.count("POST /api/auth/request")).toBe(2);
    expect(resend().disabled).toBe(true);
  });

  it("trocar e-mail volta ao primeiro passo com o e-mail digitado; o mesmo e-mail não pede outro código", async () => {
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    await typeEmailAndSend();
    fireEvent.click(screen.getByRole("button", { name: "Trocar e-mail" }));
    expect(screen.getByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(emailBox().value).toBe(EMAIL);

    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await screen.findByRole("heading", { name: "Digite o código" });
    expect(server.count("POST /api/auth/request")).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Trocar e-mail" }));
    await typeEmailAndSend("outra@example.com");
    expect(server.count("POST /api/auth/request")).toBe(2);
    expect(screen.getByText("outra@example.com")).toBeTruthy();
  });

  it("mostra o erro do servidor: login indisponível, e muitos pedidos", async () => {
    const server = fakeAccountServer();
    server.requestStatus = 503;
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: EMAIL } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Login indisponível: envio de e-mail não configurado./);
    expect(screen.getByRole("heading", { name: "Entrar" })).toBeTruthy();

    server.requestStatus = 429;
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Muitos pedidos/));
  });

  it("depois de 429 ou 503, tocar de novo não finge que o código saiu; \"Já tenho um código\" não pede outro", async () => {
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: EMAIL } });
    let asked = 0;
    for (const status of [429, 503]) {
      server.requestStatus = status;
      for (let i = 0; i < 2; i++) {
        fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
        await settle();
        expect(server.count("POST /api/auth/request")).toBe(++asked);
        expect(screen.getByRole("heading", { name: "Entrar" })).toBeTruthy();
        expect(screen.getByRole("alert").textContent).toMatch(status === 429 ? /Muitos pedidos.*em 30 s/ : /indisponível/);
      }
    }
    // outro e-mail: a espera de 30 s do 429 é só do primeiro
    fireEvent.input(emailBox(), { target: { value: "outra@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Já tenho um código" }));
    expect(await screen.findByRole("heading", { name: "Digite o código" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.body.textContent).not.toMatch(/puder entrar|Pedimos um código/);
    expect(server.count("POST /api/auth/request")).toBe(asked);

    // reenvio recusado: continua no passo do código, com o aviso, e o código que a pessoa tem entra
    server.requestStatus = 503;
    fireEvent.click(screen.getByRole("button", { name: /Reenviar código/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/indisponível/);
    fireEvent.input(codeBox(), { target: { value: "123456" } });
    expect(await screen.findByRole("navigation", { name: "Principal" })).toBeTruthy();
  });

  it("\"Já tenho um código\" pede o e-mail antes; a espera longa aparece em minutos ou horas", async () => {
    fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Já tenho um código" }));
    expect(screen.getByRole("alert").textContent).toMatch(/e-mail válido/);
    expect([45, 600, 86_400].map(waitText)).toEqual(["em 45 s", "em 10 min", "em 24 h"]);
  });

  it("sem rede: diz que não há conexão e deixa tentar de novo", async () => {
    const server = fakeAccountServer();
    server.offline = true;
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: EMAIL } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Sem conexão/);
    server.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await screen.findByRole("heading", { name: "Digite o código" });
  });
});

describe("privacidade e contato", () => {
  const contact = () => screen.getByRole("link", { name: CONTACT_EMAIL });

  it("aparecem antes do login, nos dois passos, e o detalhe abre ali mesmo", async () => {
    fakeAccountServer();
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    await screen.findByRole("heading", { name: "Entrar" });
    for (const step of [1, 2]) {
      if (step === 2) await typeEmailAndSend();
      const notice = screen.getByRole("region", { name: "Privacidade" });
      expect(notice.textContent).toMatch(/guarda seu e-mail, trajetos, lugares e tema/);
      expect(contact().getAttribute("href")).toBe(`mailto:${CONTACT_EMAIL}`);
      expect(notice.querySelector("summary")!.textContent).toBe("Saiba mais");
    }
    const details = document.querySelector<HTMLDetailsElement>(".privacy details")!;
    expect(details.open).toBe(false);
    for (const name of ["Hostinger", "Photon", "Mobilibus", "OpenStreetMap"]) expect(details.textContent).toContain(name);
    expect(sessionStore.get().status).toBe("out");
  });

  it("nos Ajustes, o contato fica junto do Sair", async () => {
    fakeAccountServer({ session: true });
    navigate("/ajustes", { replace: true });
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    const section = (await screen.findByRole("button", { name: "Sair" })).closest("section")!;
    expect(section.contains(contact())).toBe(true);
    expect(contact().getAttribute("href")).toBe(`mailto:${CONTACT_EMAIL}`);
  });
});

describe("guarda de sessão", () => {
  it("com sessão ao abrir: vai direto ao app, já com os dados da conta", async () => {
    const server = fakeAccountServer({
      session: true,
      account: { rev: 2, journeys: [journey("j1", "Descendo")], places: [{ name: "Casa", lat: 1, lng: 2 }], theme: "dark" },
    });
    navigate("/ajustes", { replace: true });
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    expect(await screen.findByRole("heading", { name: "Ajustes" })).toBeTruthy();
    expect(screen.queryByLabelText("E-mail")).toBeNull();
    expect(server.calls.slice(0, 2)).toEqual(["GET /api/auth/me", "GET /api/account"]);
    expect(readJourneys().map((j) => j.id)).toEqual(["j1"]);
    expect(readSavedPlaces()).toEqual([{ name: "Casa", lat: 1, lng: 2 }]);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByText(EMAIL)).toBeTruthy();
  });

  it("primeiro login: o que estava no aparelho sobe para a conta e continua na tela", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    savePlace("Casa", { lat: 1, lng: 2 });
    const server = fakeAccountServer();
    render(
      <AuthGate>
        <Draft />
      </AuthGate>,
    );
    await typeEmailAndSend();
    fireEvent.input(codeBox(), { target: { value: "123456" } });
    await screen.findByLabelText("Rascunho");
    expect(server.account.journeys).toEqual([journey("j1", "Descendo")]);
    expect(server.account.places).toEqual([{ name: "Casa", lat: 1, lng: 2 }]);
    expect(readJourneys()).toHaveLength(1);
    expect(readAccountMeta()).toEqual({ email: EMAIL, rev: 1, dirty: false });
  });

  it("mudança feita logo ao abrir já vai para a conta", async () => {
    const server = fakeAccountServer({ session: true });
    render(
      <AuthGate>
        <Draft />
      </AuthGate>,
    );
    await screen.findByLabelText("Rascunho");
    savePlace("Casa", { lat: 1, lng: 2 }); // sem esperar nada depois de a tela aparecer
    await waitFor(() => expect(server.account.places).toEqual([{ name: "Casa", lat: 1, lng: 2 }]), { timeout: 3000 });
  });

  it("401 numa chamada de dados leva à tela de entrada sem perder o que estava digitado", async () => {
    const server = fakeAccountServer({ session: true });
    render(
      <AuthGate>
        <Draft />
      </AuthGate>,
    );
    const draft = (await screen.findByLabelText("Rascunho")) as HTMLInputElement;
    fireEvent.input(draft, { target: { value: "Rua do Exemplo" } });

    // a sessão vence no servidor; a próxima chamada de dados do app recebe 401
    server.session = false;
    await act(async () => {
      await getJson("/api/stops/near?at=-21.7,-43.3&radius=150");
    });

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(screen.getByText(/Sua sessão terminou/)).toBeTruthy();
    // o app continua montado por baixo, escondido e sem receber toque
    expect(draft.isConnected).toBe(true);
    expect(draft.closest(".gate-app")!.hasAttribute("hidden")).toBe(true);

    await typeEmailAndSend();
    fireEvent.input(codeBox(), { target: { value: "123456" } });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Digite o código" })).toBeNull());
    const after = screen.getByLabelText("Rascunho") as HTMLInputElement;
    expect(after).toBe(draft);
    expect(after.value).toBe("Rua do Exemplo");
    expect(after.closest(".gate-app")!.hasAttribute("hidden")).toBe(false);
  });

  it("sem rede ao abrir, com a cópia de uma conta no aparelho: abre com o que tem; a rede volta e confere", async () => {
    saveJourneys([journey("j1", "Descendo")]);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 3, dirty: false }));
    const server = fakeAccountServer({ session: true, account: { rev: 3, journeys: [journey("j1", "Descendo")], places: [], theme: null } });
    server.offline = true;
    render(
      <AuthGate>
        <Draft />
      </AuthGate>,
    );
    await settle();
    await screen.findByLabelText("Rascunho");
    expect(sessionStore.get()).toEqual({ status: "in", email: EMAIL, offline: true });
    expect(readJourneys()).toHaveLength(1);

    server.offline = false;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(sessionStore.get()).toEqual({ status: "in", email: EMAIL, offline: false }));
  });

  it("sem rede ao abrir e sem conta neste aparelho: tela de entrada", async () => {
    const server = fakeAccountServer();
    server.offline = true;
    render(
      <AuthGate>
        <Draft />
      </AuthGate>,
    );
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(screen.queryByLabelText("Rascunho")).toBeNull();
  });

  it("Sair, nos Ajustes: encerra a sessão, limpa a cópia do aparelho e volta à tela de entrada", async () => {
    const server = fakeAccountServer({
      session: true,
      account: { rev: 2, journeys: [journey("j1", "Descendo")], places: [{ name: "Casa", lat: 1, lng: 2 }], theme: null },
    });
    navigate("/ajustes", { replace: true });
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(server.count("POST /api/auth/logout")).toBe(1);
    expect(server.session).toBe(false);
    expect(readJourneys()).toEqual([]);
    expect(readSavedPlaces()).toEqual([]);
    expect(readAccountMeta()).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Principal" })).toBeNull();
    // a conta no servidor continua com tudo
    expect(server.account.journeys).toHaveLength(1);
  });

  it("Sair sem rede: não sai e não apaga nada", async () => {
    const server = fakeAccountServer({ session: true, account: { rev: 2, journeys: [journey("j1", "Descendo")], places: [], theme: null } });
    navigate("/ajustes", { replace: true });
    render(
      <AuthGate>
        <App />
      </AuthGate>,
    );
    const button = await screen.findByRole("button", { name: "Sair" });
    server.offline = true;
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toMatch(/não deu para sair/);
    expect(readJourneys()).toHaveLength(1);
    expect(sessionStore.get().status).toBe("in");
  });

  it("sem sessão (como nos testes das telas), os Ajustes não mostram conta nem Sair", () => {
    navigate("/ajustes", { replace: true });
    render(<App />);
    expect(screen.queryByRole("button", { name: "Sair" })).toBeNull();
    expect(screen.getByText(/guardada neste aparelho/)).toBeTruthy();
  });
});
