/*
  Quem busca os trajetos e quando.
  - sozinho, a cada 30 s, e só com a tela visível e com rede;
  - com muitos trajetos, no máximo 5 pedidos ao mesmo tempo e 30 por minuto; o resto espera a vez
    (o servidor aceita 10 ao mesmo tempo e 60 por minuto por conta: cabem dois aparelhos);
  - nunca mais de um pedido por trajeto a cada 20 s (nem pelo botão);
  - resultado incompleto: tenta de novo assim que os 20 s permitem; se veio sem nenhuma opção, não
    apaga as opções que já estavam na tela e no aparelho;
  - servidor ocupado: respeita o `Retry-After`, até pelo botão; sozinho, espera 30 s (ou mais, se ele pedir)
    e um pouco mais, para os aparelhos não voltarem todos juntos;
  - o último resultado de cada trajeto fica guardado no aparelho e é o que aparece sem rede.
*/
import { useEffect, useMemo } from "preact/hooks";
import {
  fetchJourney,
  type JourneyFailure,
  type JourneyRequest,
  type JourneyResult,
  readLastResult,
  saveLastResult,
} from "../api/journeys.ts";
import type { JourneyResponse } from "../api/journeys-types.ts";
import { createStore, type Store, useStore } from "../lib/store.ts";
import { DEFAULT_ORIGIN_RADIUS_M, type SavedJourney } from "./saved.ts";

export const AUTO_REFRESH_MS = 30_000;
export const MIN_INTERVAL_MS = 20_000;
export const MAX_PARALLEL = 5;
export const MAX_PER_MINUTE = 30;
/** Até quanto a mais se espera, sorteado, depois de um "ocupado". */
export const BUSY_JITTER_MS = 5_000;
/** Um `Retry-After` maior que isto conta como este valor. */
const MAX_RETRY_AFTER_MS = 5 * 60_000;
const BUSY_MESSAGE = "Os horários não chegaram completos agora.";

export interface JourneyState {
  data: JourneyResponse | null;
  /** Quando o aparelho recebeu `data` (ms). */
  receivedAt: number | null;
  /** `data` veio do que estava guardado no aparelho, não da rede nesta sessão. */
  fromCache: boolean;
  loading: boolean;
  /** A última tentativa falhou (o `data` anterior, se houver, continua). */
  failure: JourneyFailure | null;
  lastAttemptAt: number | null;
  /** Quantas vezes seguidas o pedido foi repetido porque a resposta veio incompleta. */
  incompleteRetries: number;
}

export type JourneyStates = Record<string, JourneyState>;

export const EMPTY_STATE: JourneyState = {
  data: null,
  receivedAt: null,
  fromCache: false,
  loading: false,
  failure: null,
  lastAttemptAt: null,
  incompleteRetries: 0,
};

export function requestOf(journey: SavedJourney): JourneyRequest {
  const req: JourneyRequest = {
    from: { lat: journey.origin.lat, lng: journey.origin.lng },
    to: { lat: journey.destination.lat, lng: journey.destination.lng },
    toRadiusM: journey.destinationRadiusM,
  };
  // com raio guardado, a origem é um lugar; sem ele, os pontos escolhidos; sem nenhum dos dois, 250 m em volta
  if (journey.originRadiusM !== undefined) req.fromRadiusM = journey.originRadiusM;
  else if (journey.origin.stopIds.length > 0) req.fromStops = journey.origin.stopIds;
  else req.fromRadiusM = DEFAULT_ORIGIN_RADIUS_M;
  return req;
}

export interface ControllerDeps {
  fetch: (req: JourneyRequest) => Promise<JourneyResult>;
  now: () => number;
  isOnline: () => boolean;
  isVisible: () => boolean;
  /** De 0 a 1 (sem chegar a 1). */
  random: () => number;
}

const defaultDeps: ControllerDeps = {
  fetch: (req) => fetchJourney(req),
  now: () => Date.now(),
  isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine),
  isVisible: () => (typeof document === "undefined" ? true : document.visibilityState !== "hidden"),
  random: () => Math.random(),
};

export interface ControllerOptions {
  /** Guardar no aparelho o último resultado de cada trajeto e começar por ele (padrão: sim). */
  persist?: boolean;
  /** Intervalo para repetir um pedido que veio incompleto (padrão: os 20 s do intervalo mínimo). */
  incompleteRetryMs?: number;
  /** Quantas vezes repetir sozinho um resultado incompleto; depois disso, só a pedido (padrão: sem limite). */
  maxIncompleteRetries?: number;
  /** Como montar o pedido de um trajeto (padrão: requestOf). */
  toRequest?: (journey: SavedJourney) => JourneyRequest;
}

export interface JourneysController {
  store: Store<JourneyStates>;
  /** Busca agora o que os 20 s permitirem. Devolve quantos pedidos saíram. */
  refresh(): number;
  start(): void;
  stop(): void;
}

export function createJourneysController(
  journeys: readonly SavedJourney[],
  overrides: Partial<ControllerDeps> = {},
  options: ControllerOptions = {},
): JourneysController {
  const deps = { ...defaultDeps, ...overrides };
  const persist = options.persist ?? true;
  const retryMs = options.incompleteRetryMs ?? MIN_INTERVAL_MS;
  const maxRetries = options.maxIncompleteRetries ?? Infinity;
  const toRequest = options.toRequest ?? requestOf;
  const initial: JourneyStates = {};
  for (const j of journeys) {
    const last = persist ? readLastResult(j.id) : null;
    initial[j.id] = last ? { ...EMPTY_STATE, data: last.data, receivedAt: last.savedAt, fromCache: true } : EMPTY_STATE;
  }
  const store = createStore<JourneyStates>(initial);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;

  /** Trajetos à espera da vez de buscar (já marcados como `loading`). */
  let waiting: SavedJourney[] = [];
  let active = 0;
  /** Quando saíram os pedidos do último minuto. */
  let starts: number[] = [];
  let pumpTimer: ReturnType<typeof setTimeout> | null = null;
  /** Trajeto que recebeu "ocupado" -> a partir de quando pode tentar, pelo botão e sozinho. */
  const held = new Map<string, { byHand: number; auto: number }>();

  function pump(): void {
    const now = deps.now();
    starts = starts.filter((at) => now - at < 60_000);
    while (waiting.length > 0 && active < MAX_PARALLEL && starts.length < MAX_PER_MINUTE) {
      starts.push(now);
      startFetch(waiting.shift()!);
    }
    // parou pelo limite por minuto: volta quando o pedido mais antigo sair da conta
    if (waiting.length > 0 && active < MAX_PARALLEL && pumpTimer === null) {
      pumpTimer = setTimeout(() => {
        pumpTimer = null;
        pump();
      }, starts[0]! + 60_000 - now);
    }
  }

  const patch = (id: string, change: Partial<JourneyState>) => {
    const all = store.get();
    store.set({ ...all, [id]: { ...(all[id] ?? EMPTY_STATE), ...change } });
  };

  const isIncomplete = (s: JourneyState) => s.data !== null && !s.fromCache && !s.data.completeness.complete;

  /** `byHand`: pedido pelo botão (zera a contagem de repetições de resultado incompleto). */
  function fetchOne(journey: SavedJourney, byHand: boolean): boolean {
    const state = store.get()[journey.id] ?? EMPTY_STATE;
    const now = deps.now();
    if (state.loading) return false;
    const hold = held.get(journey.id);
    if (hold && now < (byHand ? hold.byHand : hold.auto)) return false;
    // um resultado incompleto pode ser repetido antes dos 20 s: é a continuação do mesmo pedido
    const retrying = isIncomplete(state) && (byHand || state.incompleteRetries < maxRetries);
    const minimum = retrying ? Math.min(retryMs, MIN_INTERVAL_MS) : MIN_INTERVAL_MS;
    if (state.lastAttemptAt !== null && now - state.lastAttemptAt < minimum) return false;
    const retries = byHand ? 0 : retrying ? state.incompleteRetries + 1 : state.incompleteRetries;
    patch(journey.id, { loading: true, lastAttemptAt: now, incompleteRetries: retries });
    waiting.push(journey);
    return true;
  }

  function startFetch(journey: SavedJourney): void {
    active++;
    patch(journey.id, { lastAttemptAt: deps.now() });
    void deps.fetch(toRequest(journey)).then((result) => {
      active--;
      const previous = store.get()[journey.id]?.data;
      held.delete(journey.id);
      if (result.ok && !result.data.completeness.complete && result.data.options.length === 0 && previous && previous.options.length > 0) {
        // vazio porque faltou consultar algo, não porque não há ônibus: fica o que já se sabia, com a hora dele
        patch(journey.id, { loading: false, failure: { ok: false, reason: "busy", message: BUSY_MESSAGE } });
      } else if (result.ok) {
        const receivedAt = deps.now();
        if (persist) saveLastResult(journey.id, result.data, receivedAt);
        patch(journey.id, {
          data: result.data,
          receivedAt,
          fromCache: false,
          loading: false,
          failure: null,
          ...(result.data.completeness.complete ? { incompleteRetries: 0 } : {}),
        });
      } else {
        if (result.reason === "busy") {
          const retryAfterMs = Math.min((result.retryAfterS ?? 0) * 1000, MAX_RETRY_AFTER_MS);
          const now = deps.now();
          held.set(journey.id, {
            byHand: now + retryAfterMs,
            auto: now + Math.max(retryAfterMs, AUTO_REFRESH_MS) + deps.random() * BUSY_JITTER_MS,
          });
        }
        patch(journey.id, { loading: false, failure: result });
      }
      pump();
      if (running) schedule();
    });
  }

  function refreshAll(byHand: boolean): number {
    if (!deps.isOnline()) return 0;
    let sent = 0;
    for (const j of journeys) if (fetchOne(j, byHand)) sent++;
    pump();
    return sent;
  }
  const refresh = () => refreshAll(true);

  /** Quanto falta para a próxima busca automática. */
  function nextDelay(): number {
    const now = deps.now();
    let delay = Infinity;
    for (const j of journeys) {
      const s = store.get()[j.id] ?? EMPTY_STATE;
      if (s.lastAttemptAt === null) return 0;
      if (isIncomplete(s) && s.incompleteRetries >= maxRetries) continue; // já repetiu o que podia: agora só a pedido
      const regular = (isIncomplete(s) ? retryMs : AUTO_REFRESH_MS) - (now - s.lastAttemptAt);
      const wait = Math.max(regular, (held.get(j.id)?.auto ?? 0) - now);
      delay = Math.min(delay, Math.max(0, wait));
    }
    return delay;
  }

  function schedule(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!running || !deps.isVisible() || !deps.isOnline() || journeys.length === 0) return;
    const delay = nextDelay();
    if (delay === Infinity) return; // nada para buscar sozinho
    timer = setTimeout(() => {
      timer = null;
      if (!running) return;
      if (deps.isVisible()) refreshAll(false);
      schedule();
    }, Math.max(1000, delay));
  }

  const onVisibility = () => {
    if (!running) return;
    if (deps.isVisible()) {
      if (nextDelay() === 0) refreshAll(false);
      schedule();
    } else if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const onOnline = () => {
    if (!running) return;
    refreshAll(false);
    schedule();
  };

  return {
    store,
    refresh,
    start() {
      if (running) return;
      running = true;
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("online", onOnline);
      // uma vez ao abrir, mesmo com a tela oculta: quem volta já encontra a resposta
      refreshAll(false);
      schedule();
    },
    stop() {
      running = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (pumpTimer !== null) clearTimeout(pumpTimer);
      pumpTimer = null;
      for (const j of waiting) patch(j.id, { loading: false, lastAttemptAt: null });
      waiting = [];
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    },
  };
}

/** Liga o controlador enquanto a tela está montada. */
export function useJourneysData(
  journeys: readonly SavedJourney[],
  options: ControllerOptions = {},
): { states: JourneyStates; refresh: () => number } {
  // a chave é o PEDIDO de cada trajeto: marcar uma linha como "minha" não recria nada nem busca de novo
  const key = JSON.stringify(journeys.map((j) => [j.id, (options.toRequest ?? requestOf)(j)]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const controller = useMemo(() => createJourneysController(journeys, {}, options), [key]);
  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);
  const states = useStore(controller.store);
  return { states, refresh: controller.refresh };
}
