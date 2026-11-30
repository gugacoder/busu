import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessInfo, PeopleItem, PeopleSummary } from "../src/access/types.ts";
import { ACCOUNT_META_KEY, readAccountMeta, stopAccountSync } from "../src/account/sync.ts";
import { getJson } from "../src/api/places.ts";
import { App } from "../src/app.tsx";
import { AuthGate, WAITING_CHECK_MS } from "../src/auth/Gate.tsx";
import { accessStore, sessionStore } from "../src/auth/session.ts";
import { readJourneys, type SavedJourney, saveJourneys } from "../src/journeys/saved.ts";
import { readSavedPlaces, savePlace } from "../src/places/saved-places.ts";
import { navigate } from "../src/router/router.tsx";
import { fakeAccountServer, type FakeServer } from "./fake-account-server.ts";

const EMAIL = "teste@example.com";
const OTHER = "outra@example.com";
const PENDING: AccessInfo = { status: "pending", expiresAt: "2026-12-29T12:00:00.000Z" };
const OPERATOR: AccessInfo = { status: "active", role: "operator" };
const FIXED: AccessInfo = { ...OPERATOR, fixed: true };

const journey = (id: string): SavedJourney => ({
  id,
  nickname: `Descendo ${id}`,
  origin: { name: "Rua do Exemplo, 100", lat: -21.76, lng: -43.35, stopIds: [] },
  destination: { name: "Centro", lat: -21.75, lng: -43.34 },
  destinationRadiusM: 300,
  myLines: [],
  originRadiusM: 250,
});

beforeEach(() => {
  sessionStore.set({ status: "loading" });
  accessStore.set(null);
});
afterEach(() => {
  stopAccountSync();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true, writable: true });
  sessionStore.set({ status: "loading" });
  accessStore.set(null);
});

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function open(path = "/") {
  navigate(path, { replace: true });
  return render(
    <AuthGate>
      <App />
    </AuthGate>,
  );
}
async function click(name: string | RegExp, root: HTMLElement = document.body) {
  const button = await within(root).findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
const dataCalls = (server: FakeServer) => server.calls.filter((c) => !c.includes("/api/auth/") && !c.includes("/api/access/"));
const visible = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

describe("na fila", () => {
  it("entra com o código e vê só a situação: nenhum dado sobe nem é pedido; aprovada, segue a migração", async () => {
    saveJourneys([journey("j1")]);
    savePlace("Casa", { lat: 1, lng: 2 });
    const server = fakeAccountServer({ access: PENDING });
    open();
    fireEvent.input(await screen.findByLabelText("E-mail"), { target: { value: EMAIL } });
    await click("Enviar código");
    await act(async () => void fireEvent.input(screen.getByLabelText("Código"), { target: { value: "123456" } }));
    const title = await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    await settle();
    expect(document.activeElement).toBe(title);
    expect(screen.getByText(/vence em 29\/12\/2026/)).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    saveJourneys([journey("j1"), journey("j2")]); // nem uma mudança no aparelho sobe
    await settle(1200);
    expect(dataCalls(server)).toEqual([]);
    expect(readJourneys()).toHaveLength(2);

    server.access = { status: "active", role: "member" };
    await visible(); // voltou para o app
    expect(await screen.findByRole("navigation", { name: "Principal" })).toBeTruthy();
    expect(server.account.journeys).toHaveLength(2);
    expect(server.account.places).toEqual([{ name: "Casa", lat: 1, lng: 2 }]);
    expect(readAccountMeta()).toMatchObject({ email: EMAIL, dirty: false });
  });

  it("confere de tempos em tempos, e não com o app fora da tela", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const server = fakeAccountServer({ session: true, access: PENDING });
    open();
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    await settle();
    const count = () => server.count("GET /api/auth/me");
    const before = count();
    await act(async () => void (await vi.advanceTimersByTimeAsync(WAITING_CHECK_MS - 1000)));
    expect(count()).toBe(before);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(count()).toBe(before + 1);
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * WAITING_CHECK_MS)));
    await visible();
    expect(count()).toBe(before + 1);
    state.mockRestore();
    await visible();
    expect(count()).toBe(before + 2);
    server.access = { ...PENDING, invited: true, waitingSeat: true };
    await click("Conferir agora");
    expect(screen.getByText(/está esperando vaga/)).toBeTruthy();
  });

  it("cancela com confirmação; depois pode pedir de novo; a fila cheia é explicada", async () => {
    const server = fakeAccountServer({ session: true, access: PENDING });
    server.routes["POST /api/access/cancel"] = () => {
      server.access = { status: "none" };
      return { ok: true };
    };
    let full = true;
    server.routes["POST /api/access/request"] = () => {
      if (full) return new Response(JSON.stringify({ error: "A fila está cheia agora.", reason: "queue_full" }), { status: 409 });
      server.access = PENDING;
      return { ok: true };
    };
    open();
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    await click("Cancelar pedido");
    const dialog = screen.getByRole("dialog", { name: "Cancelar o pedido?" });
    expect(document.activeElement?.textContent).toBe("Voltar"); // o foco começa no que não muda nada
    expect(server.count("POST /api/access/cancel")).toBe(0);
    await click("Cancelar pedido", dialog);
    await screen.findByRole("heading", { name: "Peça acesso ao Busu" });
    await click("Pedir acesso");
    expect((await screen.findByRole("alert")).textContent).toMatch(/cheia/);
    full = false;
    await click("Pedir acesso");
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
  });

  it("Sair na fila não apaga dados que nunca foram de uma conta; mudança pendente da conta pede confirmação", async () => {
    saveJourneys([journey("j1")]);
    const server = fakeAccountServer({ session: true, access: PENDING });
    open();
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    await click("Sair");
    await screen.findByRole("heading", { name: "Entrar" });
    expect(readJourneys()).toHaveLength(1);

    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 1, dirty: true }));
    server.session = true;
    act(() => sessionStore.set({ status: "restricted", email: EMAIL, access: PENDING }));
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    await click("Sair");
    const dialog = screen.getByRole("dialog", { name: "Sair sem guardar as mudanças?" });
    expect(readJourneys()).toHaveLength(1);
    await click("Sair e perder as mudanças", dialog);
    await screen.findByRole("heading", { name: "Entrar" });
    expect(readJourneys()).toEqual([]);
  });

  it("recusado vê a recusa e não tem como pedir de novo", async () => {
    fakeAccountServer({ session: true, access: { status: "refused" } });
    open();
    await screen.findByRole("heading", { name: "Seu pedido foi recusado" });
    expect(screen.queryByRole("button", { name: /Pedir|Cancelar pedido/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sair de todos os aparelhos" })).toBeTruthy();
  });
});

describe("acesso removido com o app aberto", () => {
  it("a próxima chamada fecha as telas e limpa a cópia deste aparelho", async () => {
    const server = fakeAccountServer({
      session: true,
      account: { rev: 2, journeys: [journey("j1")], places: [{ name: "Casa", lat: 1, lng: 2 }], theme: null },
    });
    open();
    await screen.findByRole("navigation", { name: "Principal" });
    expect(readJourneys()).toHaveLength(1);
    server.session = false;
    server.removed = true;
    await act(async () => void (await getJson("/api/stops/near?at=-21.7,-43.3&radius=150")));
    await screen.findByRole("heading", { name: "Seu acesso foi removido" });
    expect(document.querySelector(".gate-app")).toBeNull();
    expect(readJourneys()).toEqual([]);
    expect(readSavedPlaces()).toEqual([]);
    expect(readAccountMeta()).toBeNull();
    await click("Ir para a tela de entrada");
    await screen.findByRole("heading", { name: "Entrar" });
  });

  it("ao abrir o app depois da remoção, ou ao entrar de novo, é a mesma coisa; dados de outra conta ficam", async () => {
    saveJourneys([journey("j1")]);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 1, dirty: true }));
    const server = fakeAccountServer();
    server.removed = true;
    const { unmount } = open();
    await screen.findByRole("heading", { name: "Seu acesso foi removido" });
    expect(readJourneys()).toEqual([]);
    unmount();

    saveJourneys([journey("j1")]);
    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: OTHER, rev: 1, dirty: false }));
    server.session = true;
    server.access = { status: "removed" };
    sessionStore.set({ status: "loading" });
    const again = open();
    await screen.findByRole("heading", { name: "Seu acesso foi removido" });
    expect(readJourneys()).toHaveLength(1);
    again.unmount();

    localStorage.setItem(ACCOUNT_META_KEY, JSON.stringify({ email: EMAIL, rev: 1, dirty: false }));
    sessionStore.set({ status: "loading" });
    open();
    await screen.findByRole("heading", { name: "Seu acesso foi removido" });
    expect(readJourneys()).toEqual([]);
  });

  it("um 403 no meio do uso (foi para a fila) fecha o app sem apagar os dados; sem mudança de acesso, nada acontece", async () => {
    const server = fakeAccountServer({ session: true, account: { rev: 1, journeys: [journey("j1")], places: [], theme: null } });
    server.routes["GET /api/stops/near"] = () => new Response("{}", { status: 403 });
    open();
    await screen.findByRole("navigation", { name: "Principal" });
    await act(async () => void (await getJson("/api/stops/near?at=1,1&radius=1")));
    await settle();
    expect(screen.getByRole("navigation", { name: "Principal" })).toBeTruthy();
    server.access = { ...PENDING, waitingSeat: true };
    await act(async () => void (await getJson("/api/stops/near?at=1,1&radius=1")));
    await screen.findByRole("heading", { name: "Seu pedido foi recebido" });
    expect(readJourneys()).toHaveLength(1);
  });
});

describe("ser operator", () => {
  it("quem usa o app vê o aviso e aceita nos Ajustes; abrir não muda nada; a tela já vira a de operator", async () => {
    const invite = { operatorInvite: { expiresAt: "2026-12-06T12:00:00.000Z" } };
    const server = fakeAccountServer({ session: true, access: { status: "active", role: "member", ...invite } });
    server.routes["POST /api/access/accept-operator"] = () => {
      server.access = OPERATOR;
      return { ok: true };
    };
    server.routes["GET /api/people/summary"] = () => summary({ counts: { ...COUNTS, queue: 4 } });
    open();
    await click("Ver convite");
    expect(screen.getByRole("heading", { name: "Convite para ser operator" })).toBeTruthy();
    expect(server.count("POST /api/access/accept-operator")).toBe(0);
    expect(screen.queryByRole("link", { name: /Pessoas/ })).toBeNull();
    await click("Aceitar ser operator");
    const link = await screen.findByRole("link", { name: /Pessoas.*4 pedidos na fila/ });
    expect(link.getAttribute("href")).toBe("/ajustes/pessoas");
    expect(screen.queryByRole("link", { name: /Convidar/ })).toBeNull();
  });

  it("quem ainda não tem acesso vê primeiro o convite, e pode deixar para depois", async () => {
    fakeAccountServer({ session: true, access: { status: "none", operatorInvite: { expiresAt: "2026-12-06T12:00:00.000Z" } } });
    open();
    await screen.findByRole("heading", { name: "Convite para ser operator" });
    await click("Agora não");
    await screen.findByRole("heading", { name: "Peça acesso ao Busu" });
    await click("Ver convite para ser operator");
    expect(screen.getByRole("button", { name: "Aceitar ser operator" })).toBeTruthy();
  });
});

describe("Ajustes > Convidar", () => {
  const sent = { id: "i1", email: OTHER, sentAt: "2026-11-29T12:00:00.000Z", expiresAt: "2026-12-13T12:00:00.000Z", cancelled: false };

  it("mostra quantos restam, avisa que o endereço aparece, envia e cancela com confirmação", async () => {
    const server = fakeAccountServer({ session: true });
    const mine = { left: 2, total: 3, paused: false, sent: [] as (typeof sent)[] };
    const posted: unknown[] = [];
    server.routes["GET /api/invites"] = () => mine;
    server.routes["POST /api/invites"] = (body) => {
      posted.push(body);
      mine.left = 1;
      mine.sent = [sent];
      return { ok: true };
    };
    server.routes["POST /api/invites/cancel"] = (body) => {
      posted.push(body);
      mine.sent = [{ ...sent, cancelled: true }];
      return { ok: true };
    };
    open("/ajustes");
    const link = await screen.findByRole("link", { name: /Convidar/ });
    await act(async () => void fireEvent.click(link));
    expect(await screen.findByRole("heading", { name: "Você tem 2 convites" })).toBeTruthy();
    expect(screen.getByText(/vai mostrar o seu endereço/).textContent).toContain(EMAIL);
    fireEvent.input(screen.getByLabelText(/E-mail de quem/), { target: { value: "errado" } });
    await click("Enviar convite");
    expect(screen.getByRole("alert").textContent).toMatch(/válido/);
    expect(posted).toEqual([]);
    fireEvent.input(screen.getByLabelText(/E-mail de quem/), { target: { value: " Outra@Example.com " } });
    await click("Enviar convite");
    expect(await screen.findByRole("heading", { name: "Você tem 1 convite" })).toBeTruthy();
    expect(screen.getByText(/Convite criado para outra@example.com/)).toBeTruthy();
    await click("Cancelar o convite de outra@example.com");
    await click("Cancelar convite", screen.getByRole("dialog"));
    expect(await screen.findByText(/Cancelado; o prazo acaba em 13\/12\/2026/)).toBeTruthy();
    expect(posted).toEqual([{ email: OTHER }, { id: "i1" }]);
    // nada disso fica no aparelho
    expect(JSON.stringify({ ...localStorage })).not.toContain(OTHER);
  });

  it("sem convites ou com a pausa, não há campo; sem rede, diz que precisa de internet", async () => {
    const server = fakeAccountServer({ session: true });
    let mine = { left: 0, total: 3, paused: false, sent: [] };
    server.routes["GET /api/invites"] = () => mine;
    const { unmount } = open("/ajustes/convidar");
    await screen.findByRole("heading", { name: "Você não tem convites agora" });
    expect(screen.queryByRole("textbox")).toBeNull();
    unmount();
    mine = { left: 3, total: 3, paused: true, sent: [] };
    open("/ajustes/convidar");
    expect(await screen.findByText(/Convites pausados/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(await screen.findByText("Convidar precisa de internet")).toBeTruthy();
  });
});

const COUNTS = { queue: 1, active: 2, invites: 1, barred: 1, operators: 2, history: 3 };
function summary(more: Partial<PeopleSummary> = {}): PeopleSummary {
  return { seats: 20, taken: 2, reserved: 1, free: 17, invitesPerMember: 3, paused: false, fixed: false, counts: COUNTS, ...more };
}

function peopleServer(access: AccessInfo, lists: Partial<Record<string, PeopleItem[]>>, sum: () => PeopleSummary = summary) {
  const server = fakeAccountServer({ session: true, access });
  const posted: [string, Record<string, unknown>][] = [];
  const answers: Record<string, Response> = {};
  server.routes["GET /api/people/summary"] = sum;
  server.routes["GET /api/people/list"] = (_body, query) => {
    const items = lists[query.get("section")!] ?? [];
    const page = Number(query.get("page"));
    return { items, page, pages: query.get("section") === "active" ? 3 : 1, total: items.length };
  };
  for (const name of ["approve", "refuse", "remove", "restore", "release", "invite", "invite-cancel", "settings", "resend", "promote", "revoke"]) {
    server.routes[`POST /api/people/${name}`] = (body) => {
      posted.push([name, body]);
      return answers[name]?.clone() ?? { ok: true };
    };
  }
  return { server, posted, answers };
}
const at = "2026-11-29T12:00:00.000Z";

describe("Ajustes > Pessoas", () => {
  it("member não vê a entrada, e o endereço direto não pede nada ao servidor", async () => {
    const server = fakeAccountServer({ session: true });
    open("/ajustes/pessoas");
    expect(await screen.findByText("Esta área é dos operators")).toBeTruthy();
    expect(server.calls.filter((c) => c.includes("/api/people"))).toEqual([]);
  });

  it("fila: quem convidou e a espera; aprova direto; recusar pede confirmação; sem vaga, o erro do servidor aparece", async () => {
    const { posted, answers } = peopleServer(OPERATOR, {
      queue: [{ email: OTHER, at, status: "pending", by: "amiga@example.com", waiting: "seat" }],
    });
    open("/ajustes/pessoas");
    expect(await screen.findByText(/Convite de amiga@example.com. Esperando vaga/)).toBeTruthy();
    await click(`Recusar ${OTHER}`);
    expect(posted).toEqual([]);
    await click("Voltar", screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await click(`Recusar ${OTHER}`);
    await click("Recusar", screen.getByRole("dialog"));
    answers["approve"] = new Response(JSON.stringify({ error: "Não há vaga livre. Aumente o total.", reason: "no_seat" }), { status: 409 });
    await click(`Aprovar ${OTHER}`);
    expect(screen.getByRole("alert").textContent).toMatch(/Aumente o total/);
    expect(posted).toEqual([["refuse", { email: OTHER }], ["approve", { email: OTHER }]]);
    expect(document.activeElement?.textContent).toBe("Fila");
  });

  it("no celular, as seções são uma lista suspensa, e a seção fica no endereço; páginas", async () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    const { server, posted } = peopleServer(OPERATOR, { active: [{ email: OTHER, at, status: "active", mail: "failed" }] });
    open("/ajustes/pessoas");
    const pick = (await screen.findByLabelText("Mostrar")) as HTMLSelectElement;
    expect([...pick.options].map((o) => o.text)).toEqual([
      "Fila (1)", "Com acesso (2)", "Convites (1)", "Recusados e removidos (1)", "Operators (2)", "Vagas e convites", "Histórico",
    ]);
    await act(async () => void fireEvent.change(pick, { target: { value: "active" } }));
    expect(window.location.search).toBe("?aba=acesso");
    expect(await screen.findByText("O e-mail não foi enviado.")).toBeTruthy();
    await click(`Reenviar o e-mail para ${OTHER}`);
    await click(`Remover ${OTHER}`);
    expect(screen.getByRole("dialog").textContent).toMatch(/os dados da conta não são apagados/);
    await click("Remover", screen.getByRole("dialog"));
    expect(posted).toEqual([["resend", { kind: "approved", email: OTHER }], ["remove", { email: OTHER }]]);
    await click("Próxima");
    expect(window.location.search).toBe("?aba=acesso&p=2");
    expect(server.calls).toContain("GET /api/people/list?section=active&page=2");
  });

  it("só o fixo promove e revoga; sem vaga, o aviso vem antes de confirmar a ida para a fila", async () => {
    const operators: PeopleItem[] = [
      { email: EMAIL, at: "", fixed: true },
      { email: OTHER, at, kind: "operator" },
    ];
    const plain = peopleServer(OPERATOR, { operators });
    const { unmount } = open("/ajustes/pessoas?aba=operators");
    await screen.findByText(OTHER, { selector: "b" });
    expect(screen.queryByRole("button", { name: /Revogar/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "E-mail" })).toBeNull();
    expect(plain.posted).toEqual([]);
    unmount();

    sessionStore.set({ status: "loading" });
    const { posted, answers } = peopleServer(FIXED, { operators }, () => summary({ fixed: true }));
    open("/ajustes/pessoas?aba=operators");
    await screen.findByText(OTHER, { selector: "b" });
    fireEvent.input(screen.getByRole("textbox", { name: "E-mail" }), { target: { value: "nova@example.com" } });
    await click("Continuar");
    expect(posted).toEqual([]);
    await click("Enviar convite", screen.getByRole("dialog"));
    answers["revoke"] = new Response(JSON.stringify({ error: "Não há vaga livre", reason: "no_seat" }), { status: 409 });
    await click(`Revogar ${OTHER}`);
    await click("Revogar", screen.getByRole("dialog"));
    expect(screen.getByRole("dialog").textContent).toMatch(/vai para a fila e fica sem acesso/);
    delete answers["revoke"];
    await click("Revogar e pôr na fila", screen.getByRole("dialog"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posted).toEqual([
      ["promote", { email: "nova@example.com" }],
      ["revoke", { email: OTHER, to: "member", queueOk: false }],
      ["revoke", { email: OTHER, to: "member", queueOk: true }],
    ]);
  });

  it("no desktop, vagas, convites e pausa ficam ao lado; os números mudam ali", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true, writable: true });
    let sum = summary();
    const { posted } = peopleServer(OPERATOR, {}, () => sum);
    open("/ajustes/pessoas?aba=vagas");
    expect(await screen.findByText("Ninguém na fila")).toBeTruthy();
    const side = screen.getByRole("complementary", { name: "Vagas e convites" });
    fireEvent.input(within(side).getByLabelText("Total de vagas"), { target: { value: "25" } });
    await settle();
    await click("Salvar números", side);
    sum = summary({ paused: true });
    await click("Pausar convites", side);
    expect(await within(side).findByRole("button", { name: "Retomar convites" })).toBeTruthy();
    expect(posted).toEqual([["settings", { seats: 25, invitesPerMember: 3 }], ["settings", { paused: true }]]);
  });

  it("convite para quem foi recusado antes oferece liberar; histórico em texto", async () => {
    const { posted, answers } = peopleServer(OPERATOR, {
      history: [
        { at, by: EMAIL, action: "approve", email: OTHER },
        { at, by: EMAIL, action: "settings", email: "", detail: "total de vagas: de 20 para 25" },
      ],
    });
    const { unmount } = open("/ajustes/pessoas?aba=convites");
    answers["invite"] = new Response(JSON.stringify({ error: "Esta pessoa foi recusada ou removida. Libere o e-mail antes.", reason: "barred" }), { status: 409 });
    fireEvent.input(await screen.findByRole("textbox", { name: "E-mail" }), { target: { value: OTHER } });
    await click("Enviar convite");
    await click(`Liberar ${OTHER}`);
    expect(posted.at(-1)).toEqual(["release", { email: OTHER }]);
    unmount();
    open("/ajustes/pessoas?aba=historico");
    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]!.textContent).toContain(`${EMAIL} aprovou ${OTHER}`);
    expect(rows[1]!.textContent).toContain(`${EMAIL} mudou total de vagas: de 20 para 25`);
  });

  it("papel revogado com a tela aberta: a próxima ação fecha a área", async () => {
    const { server, answers } = peopleServer(OPERATOR, { queue: [{ email: OTHER, at, status: "pending" }] });
    open("/ajustes/pessoas");
    await screen.findByText(OTHER, { selector: "b" });
    server.access = { status: "active", role: "member" };
    answers["approve"] = new Response(JSON.stringify({ error: "não", reason: "forbidden" }), { status: 403 });
    await click(`Aprovar ${OTHER}`);
    expect(await screen.findByText("Esta área é dos operators")).toBeTruthy();
    expect(screen.queryByText(OTHER, { selector: "b" })).toBeNull();
  });

  it("sem rede: precisa de internet, e o que estava na tela some", async () => {
    peopleServer(OPERATOR, { queue: [{ email: OTHER, at, status: "pending" }] });
    open("/ajustes/pessoas");
    await screen.findByText(OTHER, { selector: "b" });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(await screen.findByText("Pessoas precisa de internet")).toBeTruthy();
    expect(screen.queryByText(OTHER, { selector: "b" })).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain(OTHER);
  });
});

describe("sair", () => {
  for (const [status, cause] of [[413, /passaram do tamanho/], [507, /sem espaço/], [500, /não conseguiu guardar/]] as const) {
    it(`com mudança que recebe ${status}: explica a causa, sem culpar a internet, e deixa sair perdendo a mudança`, async () => {
      const server = fakeAccountServer({ session: true, account: { rev: 1, journeys: [journey("j1")], places: [], theme: null } });
      open("/ajustes");
      await screen.findByRole("button", { name: "Sair" });
      server.putStatus = status;
      savePlace("Casa", { lat: 1, lng: 2 });
      await click("Sair");
      const dialog = await screen.findByRole("dialog", { name: "Sair sem guardar as mudanças?" });
      expect(dialog.textContent).toMatch(cause);
      expect(dialog.textContent).toMatch(/O problema não é a sua internet/);
      expect(dialog.textContent).toMatch(/você perde o que mudou neste aparelho/);
      expect(server.count("POST /api/auth/logout")).toBe(0);
      await click("Voltar", dialog);
      expect(readSavedPlaces()).toHaveLength(1);
      await click("Sair");
      await click("Sair e perder as mudanças", screen.getByRole("dialog"));
      await screen.findByRole("heading", { name: "Entrar" });
      expect(readSavedPlaces()).toEqual([]);
      expect(server.account.journeys).toHaveLength(1);
    });
  }

  it("sem rede, continua dizendo para conferir a internet, sem oferecer perder nada", async () => {
    const server = fakeAccountServer({ session: true });
    open("/ajustes");
    await screen.findByRole("button", { name: "Sair" });
    savePlace("Casa", { lat: 1, lng: 2 });
    server.offline = true;
    await click("Sair");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Confira a internet/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("de todos os aparelhos: pede confirmação, guarda as mudanças antes e vale também na fila", async () => {
    const server = fakeAccountServer({ session: true });
    open("/ajustes");
    await screen.findByRole("button", { name: "Sair" });
    savePlace("Casa", { lat: 1, lng: 2 });
    await click("Sair de todos os aparelhos");
    expect(server.session).toBe(true);
    await click("Sair de todos", screen.getByRole("dialog"));
    await screen.findByRole("heading", { name: "Entrar" });
    expect(server.calls.filter((c) => /PUT|logout/.test(c))).toEqual(["PUT /api/account", "POST /api/auth/logout-all"]);
    expect(readSavedPlaces()).toEqual([]);

    server.session = true;
    act(() => sessionStore.set({ status: "restricted", email: EMAIL, access: PENDING }));
    await click("Sair de todos os aparelhos");
    await click("Sair de todos", screen.getByRole("dialog"));
    await screen.findByRole("heading", { name: "Entrar" });
    expect(server.count("POST /api/auth/logout-all")).toBe(2);
  });
});

describe("privacidade", () => {
  it("fala de fila, convites, operators, histórico, registro depois da exclusão e \"não quero convites\"", async () => {
    fakeAccountServer();
    open();
    await screen.findByRole("heading", { name: "Entrar" });
    const text = document.querySelector(".privacy details")!.textContent!;
    for (const part of [/vence em 30 dias/, /Os operators .*veem o e-mail/, /mostra à pessoa convidada o endereço de quem convidou/, /até 180 dias/, /Por 1 ano/, /não receber mais convites/]) {
      expect(text).toMatch(part);
    }
  });
});
