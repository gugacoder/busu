/*
  Do contrato para o que a tela mostra. Funções puras: recebem a resposta, o trajeto e a hora
  do aparelho, e devolvem os ônibus em ordem de chegada, já com a idade do GPS recalculada.
*/
import type { JourneyDepartureDto, JourneyOptionDto, JourneyResponse } from "../api/journeys-types.ts";
import type { SavedJourney } from "./saved.ts";

/** "far": longe do ponto, a hora primeiro. "at": no ponto, os pontos primeiro. */
export type Highlight = "far" | "at";

/** A pessoa está "no ponto" quando está a até isto de um ponto de embarque. */
export const AT_STOP_RADIUS_M = 80;

/** Até aqui o GPS é presente ("visto há 40 s"). O GPS da base se renova a cada 20 a 40 s. */
export const GPS_FRESH_S = 90;
/** Até aqui é passado ("estava a 5 pontos às 13:55"); depois, "sem sinal" e só a hora. */
export const GPS_GONE_S = 300;
/** Uma passagem some da lista este tempo depois da hora dela. */
export const PASSED_GRACE_S = 60;
/** Resposta guardada mais velha que isto não vale mais nem como "o que eu sabia". */
export const RESULT_EXPIRES_S = 6 * 3600;

/**
 * "live": ônibus de verdade, visto agora. "old": visto há alguns minutos (vai para o passado).
 * "gone": ônibus que sumiu; sobra a hora. "table": só horário de tabela.
 */
export type BusState = "live" | "old" | "gone" | "table";

export interface BusView {
  key: string;
  line: string;
  /** A linha não está entre as que a pessoa marcou como dela. */
  isNew: boolean;
  /** Nome da linha na base. */
  routeName: string;
  state: BusState;
  /** Instante da passagem no ponto de embarque (ms). */
  at: number;
  /** "14:08". */
  clock: string;
  tomorrow: boolean;
  /** Só com ônibus de verdade. */
  stopsAway: number | null;
  atOrPastBoarding: boolean;
  gpsAgeS: number | null;
  /** Hora do GPS, "13:52". */
  gpsClock: string | null;
  /** O ponto de embarque DESTA passagem, já encurtado, e o id dele. */
  boardingName: string;
  boardingStopId: number;
  /** "Av. Rio Branco, 2004", já encurtado. */
  dropName: string | null;
  dropDistanceM: number | null;
}

export interface LineTime {
  line: string;
  clock: string;
}

export interface VariantView {
  /** Letreiro da viagem. */
  headsign: string;
  dropName: string;
  dropDistanceM: number;
}

/** Uma linha que serve ao trajeto: aparece uma vez só, com a próxima passagem dela. */
export interface LineView {
  line: string;
  isNew: boolean;
  routeName: string;
  /** A próxima passagem desta linha; null quando não há nenhuma conhecida. */
  next: BusView | null;
  /** A seguinte à próxima. */
  following: BusView | null;
  /** Todas as que ainda não passaram, em ordem (hoje e amanhã). */
  departures: BusView[];
  /** Onde embarca, já encurtado. */
  boardingName: string;
  /** As variantes da linha (viagens com letreiro diferente) e onde cada uma deixa. */
  variants: VariantView[];
}

export interface JourneyView {
  /** Uma por linha, em ordem de quem passa antes; as sem passagem conhecida vão ao fim. */
  lines: LineView[];
  /** A última de hoje entre todas as linhas, se ainda não passou. */
  lastToday: LineTime | null;
  /** A primeira de amanhã. */
  firstTomorrow: LineTime | null;
  /** Não passa mais nada hoje: tudo o que aparece é de amanhã. */
  endedToday: boolean;
  /** A resposta trouxe alguma linha que serve. */
  hasOptions: boolean;
}

const TZ = "America/Sao_Paulo";
const fmtHM = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtHMS = new Intl.DateTimeFormat("pt-BR", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** Hora local de Juiz de Fora, "13:58". */
export function clockHM(ms: number): string {
  return fmtHM.format(new Date(ms));
}
/** "13:58:20". */
export function clockHMS(ms: number): string {
  return fmtHMS.format(new Date(ms));
}

/** "visto há 40 s" precisa de "há 40 s"; depois de um minuto, "há 2 min". */
export function ageWords(seconds: number): string {
  const tens = Math.max(10, Math.round(seconds / 10) * 10);
  if (tens < 60) return `há ${tens} s`;
  return `há ${Math.max(1, Math.floor(seconds / 60))} min`;
}

export function stopsWords(stopsAway: number, atOrPastBoarding: boolean): string {
  if (atOrPastBoarding || stopsAway <= 0) return "chegando";
  return stopsAway === 1 ? "a 1 ponto" : `a ${stopsAway} pontos`;
}

/** O nome do ponto na base é um endereço comprido; fica só o logradouro e o número. */
export function shortStopName(name: string): string {
  const semCidade = name.replace(/\s*Juiz de Fora.*$/i, "");
  // "2004-2006" é a faixa de numeração do quarteirão: basta o primeiro número
  const logradouro = (semCidade.split(/\s+-\s+/)[0] ?? semCidade).replace(/(\d+)-\d+\b/, "$1").trim();
  return logradouro === "" ? name.trim() : logradouro;
}

function departuresOf(option: JourneyOptionDto): JourneyDepartureDto[] {
  const all = [...option.today, ...option.tomorrow];
  for (const d of [option.next, option.following, option.lastToday, option.firstTomorrow]) {
    if (d && !all.some((x) => x.feedId === d.feedId && x.at === d.at)) all.push(d);
  }
  return all;
}

function busOf(option: JourneyOptionDto, d: JourneyDepartureDto, journey: SavedJourney, nowMs: number): BusView {
  const variant = option.variants.find((v) => v.tripId === d.tripId);
  const alight = variant?.alight ?? option.alight;
  const at = Date.parse(d.at);
  const base = {
    key: `${option.id}|${d.feedId}|${d.at}`,
    line: option.routeNumber,
    isNew: !journey.myLines.includes(option.routeNumber),
    routeName: option.routeName,
    at,
    clock: d.clock.slice(0, 5),
    tomorrow: d.tomorrow,
    boardingName: shortStopName(option.boarding.name),
    boardingStopId: option.boarding.stopId,
    dropName: alight ? shortStopName(alight.name) : null,
    dropDistanceM: alight ? alight.distanceToDestinationM : null,
  };
  if (d.kind !== "real") {
    return { ...base, state: "table", stopsAway: null, atOrPastBoarding: false, gpsAgeS: null, gpsClock: null };
  }
  const gpsMs = Date.parse(d.gpsAt);
  const gpsAgeS = Math.max(0, Math.round((nowMs - gpsMs) / 1000));
  const state: BusState = gpsAgeS <= GPS_FRESH_S ? "live" : gpsAgeS <= GPS_GONE_S ? "old" : "gone";
  return {
    ...base,
    state,
    stopsAway: d.stopsAway,
    atOrPastBoarding: d.atOrPastBoarding,
    gpsAgeS,
    gpsClock: clockHM(gpsMs),
  };
}

export function isExpired(response: JourneyResponse, nowMs: number): boolean {
  return nowMs - Date.parse(response.generatedAt) > RESULT_EXPIRES_S * 1000;
}

export function buildJourneyView(response: JourneyResponse, journey: SavedJourney, nowMs: number): JourneyView {
  // a mesma linha pode vir em mais de uma opção (outro ponto de embarque): junta pelo número
  const byLine = new Map<string, LineView>();
  for (const option of response.options) {
    let line = byLine.get(option.routeNumber);
    if (!line) {
      line = {
        line: option.routeNumber,
        isNew: !journey.myLines.includes(option.routeNumber),
        routeName: option.routeName,
        next: null,
        following: null,
        departures: [],
        boardingName: shortStopName(option.boarding.name),
        variants: [],
      };
      byLine.set(option.routeNumber, line);
    }
    for (const d of departuresOf(option)) {
      const bus = busOf(option, d, journey, nowMs);
      if (bus.at >= nowMs - PASSED_GRACE_S * 1000) line.departures.push(bus);
    }
    for (const v of option.variants) {
      const variant = {
        headsign: v.headsign,
        dropName: shortStopName(v.alight.name),
        dropDistanceM: v.alight.distanceToDestinationM,
      };
      if (!line.variants.some((x) => x.headsign === variant.headsign && x.dropName === variant.dropName)) {
        line.variants.push(variant);
      }
    }
  }

  const lines = [...byLine.values()];
  for (const line of lines) {
    line.departures.sort((a, b) => a.at - b.at);
    line.next = line.departures[0] ?? null;
    line.following = line.departures[1] ?? null;
  }
  lines.sort((a, b) => (a.next?.at ?? Infinity) - (b.next?.at ?? Infinity) || a.line.localeCompare(b.line));

  const all = lines.flatMap((l) => l.departures).sort((a, b) => a.at - b.at);
  const today = all.filter((b) => !b.tomorrow);
  const last = today[today.length - 1];
  const first = all.find((b) => b.tomorrow);
  return {
    lines,
    lastToday: last ? { line: last.line, clock: last.clock } : null,
    firstTomorrow: first ? { line: first.line, clock: first.clock } : null,
    endedToday: all.length > 0 && today.length === 0,
    hasOptions: response.options.length > 0,
  };
}
