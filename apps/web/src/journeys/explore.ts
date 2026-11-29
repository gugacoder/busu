/*
  Explorar: o que mora na URL, os lugares usados há pouco e as contas do resultado.
  Funções puras (e um pouquinho de armazenamento para os lugares recentes).
*/
import type { JourneyRequest } from "../api/journeys.ts";
import type { BoardingStopDto, CandidateStopDto, JourneyResponse } from "../api/journeys-types.ts";
import type { PlaceResultDto, StopNearDto } from "../api/places-types.ts";
import { requestOf } from "./controller.ts";
import { fold, offsetM, RADIUS_STEPS_M, stopLetter } from "./draft.ts";
import { DEFAULT_ORIGIN_RADIUS_M, ORIGIN_RADIUS_STEPS_M, type SavedJourney } from "./saved.ts";
import { type JourneyView, type LineView, shortStopName } from "./view.ts";

export interface Place {
  name: string;
  lat: number;
  lng: number;
}

export const DEFAULT_DEST_RADIUS_M = 400;
export const WIDER_DEST_RADIUS_M = 600;
/** Em volta da origem: de perto por padrão, para não despejar os pontos de três quarteirões. */
export const DEFAULT_FROM_RADIUS_M = DEFAULT_ORIGIN_RADIUS_M;
/** Sem uso desde que a origem amplia em degraus (ORIGIN_RADIUS_STEPS_M, em saved.ts). */
export const WIDER_FROM_RADIUS_M = 400;
/** Resultado incompleto: repete com este intervalo, no máximo este número de vezes. */
export const INCOMPLETE_RETRY_MS = 3000;
export const MAX_INCOMPLETE_RETRIES = 5;
/** Quantas linhas a lista mostra antes do "ver as outras N", e a partir de quantas aparece o filtro. */
export const SHOWN_LINES = 6;
export const FILTER_FROM = 10;

export interface ExploreQuery {
  from: Place | null;
  to: Place | null;
  /** Raio de busca de pontos em volta da origem, em metros. */
  fromRadiusM: number;
  /** Raio do destino, em metros. */
  radiusM: number;
  line: string | null;
}

function placeOf(coord: string | null, name: string | null): Place | null {
  const [lat, lng] = (coord ?? "").split(",").map(Number);
  if (coord === null || lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { name: name && name.trim() !== "" ? name : "lugar apontado", lat, lng };
}

const positive = (raw: string | null, fallback: number) => {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) && n > 0 ? n : fallback;
};

export function readExplore(search: string): ExploreQuery {
  const p = new URLSearchParams(search);
  return {
    from: placeOf(p.get("de"), p.get("deNome")),
    to: placeOf(p.get("para"), p.get("paraNome")),
    fromRadiusM: positive(p.get("raioDe"), DEFAULT_FROM_RADIUS_M),
    radiusM: positive(p.get("raio"), DEFAULT_DEST_RADIUS_M),
    line: p.get("linha"),
  };
}

export function exploreQuery(q: ExploreQuery): string {
  const p = new URLSearchParams();
  if (q.from) {
    p.set("de", `${q.from.lat},${q.from.lng}`);
    p.set("deNome", q.from.name);
  }
  if (q.to) {
    p.set("para", `${q.to.lat},${q.to.lng}`);
    p.set("paraNome", q.to.name);
  }
  if (q.fromRadiusM !== DEFAULT_FROM_RADIUS_M) p.set("raioDe", String(q.fromRadiusM));
  if (q.radiusM !== DEFAULT_DEST_RADIUS_M) p.set("raio", String(q.radiusM));
  if (q.line) p.set("linha", q.line);
  const s = p.toString().replace(/%2C/g, ",");
  return s ? "?" + s : "";
}

/** A busca como um "trajeto" de mentira, para reaproveitar o controlador e a gaveta. Nada disto é guardado. */
export interface ExploreJourney extends SavedJourney {
  originRadiusM: number;
}

export function exploreJourney(q: ExploreQuery): ExploreJourney | null {
  if (!q.from || !q.to) return null;
  return {
    id: `explorar:${q.from.lat},${q.from.lng}:${q.fromRadiusM}:${q.to.lat},${q.to.lng}:${q.radiusM}`,
    nickname: `${q.from.name} → ${q.to.name}`,
    origin: { ...q.from, stopIds: [] },
    destination: q.to,
    destinationRadiusM: q.radiusM,
    myLines: [],
    originRadiusM: q.fromRadiusM,
  };
}

/** O pedido de uma busca: a origem é um LUGAR (sem pontos escolhidos), com o raio dela. */
export function exploreRequest(journey: SavedJourney): JourneyRequest {
  const radius = (journey as Partial<ExploreJourney>).originRadiusM;
  return radius === undefined ? requestOf(journey) : { ...requestOf(journey), fromRadiusM: radius };
}

/* ---------- lugares usados há pouco (no aparelho, até 6) ---------- */

export const RECENT_KEY = "busu:lugares-recentes";
export const RECENT_MAX = 6;

export function readRecent(): Place[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is Place =>
          typeof p === "object" && p !== null && typeof p.name === "string" && Number.isFinite(p.lat) && Number.isFinite(p.lng),
      )
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** Põe o lugar na frente (sem repetir) e corta em 6. */
export function rememberPlace(place: Place): Place[] {
  const rest = readRecent().filter((p) => !(p.lat === place.lat && p.lng === place.lng));
  const next = [{ name: place.name, lat: place.lat, lng: place.lng }, ...rest].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // sem armazenamento: os atalhos valem só enquanto a tela está aberta
  }
  return next;
}

/* ---------- a busca de lugar ---------- */

/**
 * Como mostrar um resultado. Ponta de linha aparece duas vezes (uma por ponta) com o mesmo nome:
 * o que diferencia é ONDE fica a ponta, então isso vai para o título.
 */
export function placeTitle(r: PlaceResultDto): { title: string; where: string | null; sub: string } {
  if (r.kind !== "line-end") return { title: r.name, where: null, sub: r.subtitle };
  const [line, ...rest] = r.subtitle.split(" · ");
  const where = rest.join(" · ");
  return { title: r.name, where: where === "" ? null : `em ${where}`, sub: line ?? r.subtitle };
}

/* ---------- em que altura da rua ---------- */

/** "Av. Barão do Rio Branco 2017" → "avenida barao do rio branco" (para comparar a rua do ponto com a da busca). */
export function streetKey(text: string): string {
  return fold(shortStopName(text))
    .replace(/\b\d[\d-]*\b.*$/, "")
    .replace(/\bav\.?(?=\s)/, "avenida")
    .replace(/\br\.?(?=\s)/, "rua")
    .replace(/\s+/g, " ")
    .trim();
}

export function houseNumber(stopName: string): number | null {
  const m = /\s(\d+)(?:-\d+)?\s*$/.exec(shortStopName(stopName));
  return m ? Number(m[1]) : null;
}

/** Só os pontos da rua, na ordem geográfica ao longo dela (com a numeração crescendo, quando dá para saber). */
export function stopsAlongStreet(stops: readonly StopNearDto[], street: string): StopNearDto[] {
  const key = streetKey(street);
  const seen = new Set<number>();
  const mine = stops.filter((s) => streetKey(s.name) === key && !seen.has(s.id) && seen.add(s.id));
  if (mine.length < 3) return [...mine].sort((a, b) => (houseNumber(a.name) ?? 0) - (houseNumber(b.name) ?? 0));
  // o eixo da rua: os dois pontos mais afastados entre si
  let a = mine[0]!;
  let b = mine[1]!;
  let far = -1;
  for (const p of mine) {
    for (const q of mine) {
      const o = offsetM(p, q);
      const d = o.x * o.x + o.y * o.y;
      if (d > far) {
        far = d;
        a = p;
        b = q;
      }
    }
  }
  const axis = offsetM(a, b);
  const along = (s: StopNearDto) => {
    const o = offsetM(a, s);
    return o.x * axis.x + o.y * axis.y;
  };
  const ordered = [...mine].sort((p, q) => along(p) - along(q));
  const first = houseNumber(ordered[0]!.name);
  const last = houseNumber(ordered[ordered.length - 1]!.name);
  return first !== null && last !== null && first > last ? ordered.reverse() : ordered;
}

/* ---------- o resultado ---------- */

export interface BoardingView {
  stopId: number;
  /** A, B, C… do mais perto ao mais longe; null quando só há um ponto de embarque. */
  letter: string | null;
  name: string;
  distanceM: number | null;
  /** Linhas que embarcam neste ponto. */
  lines: string[];
}

export interface ExploreResult {
  /** Os pontos em que se embarca, do mais perto ao mais longe. */
  boardings: BoardingView[];
  /** Um ponto mais perto que os de embarque, por onde passam linhas e nenhuma serve. */
  nearerUseless: { distanceM: number; linesTotal: number } | null;
  /** Ônibus de verdade primeiro; depois as de tabela, por horário. */
  lines: LineView[];
  liveCount: number;
  /** A letra do ponto de embarque de cada linha (só quando há mais de um ponto). */
  letterOf: Record<string, string>;
}

const isLive = (l: LineView) => l.next !== null && (l.next.state === "live" || l.next.state === "old");

export function buildExploreResult(data: JourneyResponse, view: JourneyView): ExploreResult {
  const used = [...data.boarding.used].sort((a, b) => (a.distanceFromOriginM ?? 0) - (b.distanceFromOriginM ?? 0));
  const many = used.length > 1;
  const boardings: BoardingView[] = used.map((u: BoardingStopDto, i) => ({
    stopId: u.stopId,
    letter: many ? stopLetter(i) : null,
    name: shortStopName(u.name),
    distanceM: u.distanceFromOriginM,
    lines: data.options.filter((o) => o.boarding.stopId === u.stopId).map((o) => o.routeNumber),
  }));
  const nearestUsed = Math.min(...boardings.map((b) => b.distanceM ?? Infinity));
  const useless = data.boarding.candidates
    .filter(
      (c: CandidateStopDto) =>
        !c.usedForBoarding && c.linesServing === 0 && c.linesTotal > 0 && c.distanceFromOriginM !== null && c.distanceFromOriginM < nearestUsed,
    )
    .sort((a, b) => (a.distanceFromOriginM ?? 0) - (b.distanceFromOriginM ?? 0))[0];

  const byTime = (a: LineView, b: LineView) => (a.next?.at ?? Infinity) - (b.next?.at ?? Infinity) || a.line.localeCompare(b.line);
  const live = view.lines.filter(isLive).sort(byTime);
  const table = view.lines.filter((l) => !isLive(l)).sort(byTime);
  const lines = [...live, ...table].map((l) => ({ ...l, isNew: false })); // "+ nova" não faz sentido aqui

  const letterOf: Record<string, string> = {};
  if (many) {
    for (const l of lines) {
      // o ponto onde se embarca na PRÓXIMA passagem da linha; sem passagem, o primeiro ponto que a tem
      const stopId = l.next?.boardingStopId ?? boardings.find((b) => b.lines.includes(l.line))?.stopId;
      const letter = boardings.find((b) => b.stopId === stopId)?.letter;
      if (letter) letterOf[l.line] = letter;
    }
  }
  return {
    boardings,
    nearerUseless: useless ? { distanceM: useless.distanceFromOriginM ?? 0, linesTotal: useless.linesTotal } : null,
    lines,
    liveCount: live.length,
    letterOf,
  };
}

/** O raio de busca de pontos que /novo precisa para enxergar todos os pontos de embarque usados. */
export function radiusCovering(boardings: readonly BoardingView[]): number {
  const far = Math.max(0, ...boardings.map((b) => b.distanceM ?? 0));
  // com a origem ampliada, o embarque pode ficar além dos degraus de /novo: vale o maior raio da origem
  const widest = ORIGIN_RADIUS_STEPS_M[ORIGIN_RADIUS_STEPS_M.length - 1]!;
  return [...RADIUS_STEPS_M, widest].find((r) => r >= far) ?? widest;
}

/* ---------- com mais de um ponto de embarque: o mais perto primeiro ---------- */

export interface BoardingGroup {
  boarding: BoardingView;
  /** As linhas deste ponto que NÃO estão na lista principal. */
  lines: LineView[];
}

/**
 * A lista principal são as linhas do ponto de embarque MAIS PERTO. As dos outros pontos ficam atrás
 * de um toque, com uma exceção: linha de outro ponto com ônibus de verdade chegando antes de
 * qualquer uma do ponto mais perto sobe para a lista principal (com a letra do ponto dela).
 */
export function splitByBoarding(result: ExploreResult): { main: LineView[]; others: BoardingGroup[] } {
  const [nearest, ...rest] = result.boardings;
  if (!nearest || rest.length === 0 || nearest.letter === null) return { main: result.lines, others: [] };
  const letter = (l: LineView) => result.letterOf[l.line];
  const mine = result.lines.filter((l) => letter(l) === nearest.letter);
  const firstMine = Math.min(...mine.map((l) => l.next?.at ?? Infinity));
  const promoted = (l: LineView) => letter(l) !== nearest.letter && isLive(l) && (l.next?.at ?? Infinity) < firstMine;
  return {
    main: result.lines.filter((l) => letter(l) === nearest.letter || promoted(l)),
    others: rest.map((boarding) => ({ boarding, lines: result.lines.filter((l) => letter(l) === boarding.letter && !promoted(l)) })),
  };
}

/* ---------- as alturas de uma rua dizem o lado ---------- */

/**
 * O sentido de um ponto, como alguém na rua diria: os próximos bairros depois dele ("Mariano Procópio
 * e Santa Terezinha"), que o servidor manda em `towards`. Só vale quando a maioria das linhas do ponto
 * segue para lá: num ponto onde quase tudo está chegando ao fim da linha, `towards` fala de uma linha só.
 * Sem isso (ou com resposta antiga do servidor), cai nos fins de linha.
 */
export function stopSense(stop: StopNearDto): string | null {
  return towardsSense(stop) ?? lineEndsSense(stop);
}

/** Só os próximos bairros (o primeiro e, se também pesar, o segundo); null quando não dá para dizer por eles. */
export function towardsSense(stop: StopNearDto): string | null {
  const towards = stop.towards ?? [];
  const first = towards[0];
  if (!first || first.lineCount * 2 < stop.lines.length) return null;
  const second = towards[1];
  return second && second.lineCount * 2 >= stop.lines.length ? `${first.name} e ${second.name}` : first.name;
}

/** Os dois fins de linha mais comuns das linhas que passam no ponto ("Centro e Bandeirantes"), ou null. */
export function lineEndsSense(stop: StopNearDto): string | null {
  const count = new Map<string, number>();
  for (const l of stop.lines) {
    const d = l.headings[0]?.destination;
    if (d) count.set(d, (count.get(d) ?? 0) + 1);
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2);
  return top.length === 0 ? null : top.map(([d]) => d).join(" e ");
}

/**
 * Deste ponto alguma linha segue na direção do destino? Só dá para saber pelo NOME dos próximos
 * bairros e de onde a linha termina (é o que a busca de pontos devolve): quando nenhum nome bate,
 * a resposta é "não sei" (false).
 * O nome da LINHA não serve: a mesma linha passa nos dois lados da rua.
 */
export function headsTo(stop: StopNearDto, destinationName: string): boolean {
  const words = fold(destinationName)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const names = [...(stop.towards ?? []).map((t) => t.name), ...stop.lines.flatMap((l) => l.headings.map((h) => h.destination))];
  return names.some((n) => words.some((w) => fold(n).includes(w)));
}
