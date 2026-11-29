/*
  O rascunho de um trajeto novo. Mora inteiro na URL de /novo (nada é gravado antes do "Guardar"):
  o passo e tudo o que já foi escolhido. Funções puras: ler da query, escrever na query, e montar
  o trajeto guardado a partir do rascunho e das respostas do servidor.
*/
import type { DestinationDto, LineAtStopDto, StopNearDto } from "../api/places-types.ts";
import type { SavedJourney } from "./saved.ts";
import { shortStopName } from "./view.ts";

export const STEPS = ["de-onde", "para-onde", "parte", "linhas", "nome", "confirmar"] as const;
export type Step = (typeof STEPS)[number];

/** Os passos deste rascunho: "em que parte do bairro" só existe quando o bairro tem mais de uma rua. */
export function stepsFor(hasParts: boolean): Step[] {
  return STEPS.filter((s) => hasParts || s !== "parte");
}

/** O valor de `street` quando a pessoa disse "tanto faz, qualquer parte". */
export const ANY_STREET = "*";

export const DEFAULT_RADIUS_M = 150;
export const SEARCH_RADIUS_M = 300;
export const RADIUS_STEPS_M = [150, 300, 600] as const;
/** Um ponto sozinho a menos disto, estando no lugar, já vem marcado. */
export const AUTO_PICK_M = 30;
export const DESTINATION_RADIUS_M = 400;

export interface Draft {
  step: Step;
  /** Como a origem foi procurada: pela localização ("aqui") ou pelo nome ("busca"). */
  mode: "aqui" | "busca" | null;
  /** O texto buscado. */
  q: string;
  /** Onde os pontos foram procurados. */
  at: { lat: number; lng: number } | null;
  radiusM: number;
  /** Pontos de embarque marcados. */
  stopIds: number[];
  /** Id do destino escolhido (o da resposta de /api/destinations). */
  dest: string | null;
  /** Em que parte do bairro: o nome da rua, ANY_STREET ("tanto faz") ou null (ainda não disse). */
  street: string | null;
  /** Linhas que a pessoa desmarcou (não entram em "minhas"). */
  off: string[];
  /** O apelido digitado; null = ainda não mexeu (vale a primeira sugestão). */
  name: string | null;
  /**
   * Rascunho pronto, vindo do Explorar: o destino é um lugar exato (e não um bairro do caminho)
   * e as linhas são as que serviram lá. Quando `destAt` existe, `dest` vale EXPLORED_DEST.
   */
  destAt: { lat: number; lng: number } | null;
  destName: string | null;
  only: string[] | null;
  /** Só em rascunho vindo do Explorar: o raio em que a origem procurou pontos (vai guardado com o trajeto). */
  fromRadiusM: number | null;
}

/** O valor de `dest` quando o destino veio pronto do Explorar. */
export const EXPLORED_DEST = "explorado";

const isStep = (v: string | null): v is Step => STEPS.includes(v as Step);

export function readDraft(search: string): Draft {
  const p = new URLSearchParams(search);
  const [lat, lng] = (p.get("at") ?? "").split(",").map(Number);
  const radius = Number(p.get("raio"));
  const mode = p.get("modo");
  const step = p.get("passo");
  const [dLat, dLng] = (p.get("destEm") ?? "").split(",").map(Number);
  const fromRadius = Number(p.get("raioDe"));
  const destAt =
    p.has("destEm") && dLat !== undefined && dLng !== undefined && Number.isFinite(dLat) && Number.isFinite(dLng) ? { lat: dLat, lng: dLng } : null;
  return {
    step: isStep(step) ? step : "de-onde",
    mode: mode === "aqui" || mode === "busca" ? mode : null,
    q: p.get("q") ?? "",
    at: lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) && p.has("at") ? { lat, lng } : null,
    radiusM: Number.isFinite(radius) && radius > 0 ? radius : DEFAULT_RADIUS_M,
    stopIds: (p.get("pts") ?? "")
      .split(",")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0),
    dest: p.get("dest"),
    street: p.get("rua"),
    off: (p.get("fora") ?? "").split(",").filter((s) => s !== ""),
    name: p.has("nome") ? (p.get("nome") ?? "") : null,
    destAt,
    destName: destAt ? (p.get("destNome") ?? "lugar apontado") : null,
    only: destAt && p.has("linhas") ? (p.get("linhas") ?? "").split(",").filter((s) => s !== "") : null,
    fromRadiusM: destAt && p.has("raioDe") && Number.isFinite(fromRadius) && fromRadius > 0 ? fromRadius : null,
  };
}

/** A query de /novo para um rascunho (só o que tem valor entra). */
export function draftQuery(d: Draft): string {
  const p = new URLSearchParams();
  p.set("passo", d.step);
  if (d.mode) p.set("modo", d.mode);
  if (d.q) p.set("q", d.q);
  if (d.at) p.set("at", `${d.at.lat},${d.at.lng}`);
  if (d.at && d.radiusM !== DEFAULT_RADIUS_M) p.set("raio", String(d.radiusM));
  if (d.stopIds.length > 0) p.set("pts", d.stopIds.join(","));
  if (d.dest) p.set("dest", d.dest);
  if (d.dest && d.street) p.set("rua", d.street);
  if (d.off.length > 0) p.set("fora", d.off.join(","));
  if (d.name !== null) p.set("nome", d.name);
  if (d.destAt) {
    p.set("destEm", `${d.destAt.lat},${d.destAt.lng}`);
    if (d.destName) p.set("destNome", d.destName);
    if (d.only) p.set("linhas", d.only.join(","));
    if (d.fromRadiusM !== null) p.set("raioDe", String(d.fromRadiusM));
  }
  return "?" + p.toString().replace(/%2C/g, ",");
}

/** Sem acento e sem caixa, para o filtro de texto. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export interface HeadingGroup {
  destination: string;
  /** Números das linhas (ou o nome, quando a linha não tem número). */
  lines: string[];
}

export const lineLabel = (l: { number: string | null; name: string }) => l.number ?? l.name;

/** "151 → Passos · 103, 105, 109 → Centro": as linhas do ponto, agrupadas pelo destino. */
export function groupHeadings(lines: readonly LineAtStopDto[]): HeadingGroup[] {
  const groups: HeadingGroup[] = [];
  for (const line of lines) {
    const destination = line.headings.map((h) => h.destination).join(" ou ") || "?";
    let g = groups.find((x) => x.destination === destination);
    if (!g) {
      g = { destination, lines: [] };
      groups.push(g);
    }
    g.lines.push(lineLabel(line));
  }
  return groups.sort((a, b) => b.lines.length - a.lines.length || a.destination.localeCompare(b.destination));
}

/** A letra do ponto na lista e no esquema: A, B, C… */
export const stopLetter = (index: number) => String.fromCharCode(65 + (index % 26));

/** Posição relativa de um ponto, em metros, com o norte para cima (x para leste, y para norte). */
export function offsetM(from: { lat: number; lng: number }, to: { lat: number; lng: number }): { x: number; y: number } {
  const rad = Math.PI / 180;
  return {
    x: (to.lng - from.lng) * rad * 6_371_000 * Math.cos(from.lat * rad),
    y: (to.lat - from.lat) * rad * 6_371_000,
  };
}

/** As linhas (com número) que servem ao destino, a partir dos pontos marcados. */
export function linesOf(destination: DestinationDto): { number: string; name: string }[] {
  const out: { number: string; name: string }[] = [];
  for (const l of destination.lines) {
    if (l.number !== null && !out.some((x) => x.number === l.number)) out.push({ number: l.number, name: l.name });
  }
  return out.sort((a, b) => a.number.localeCompare(b.number, "pt-BR", { numeric: true }));
}

/** O nome do lugar de onde se sai: o bairro do primeiro ponto marcado, ou o endereço curto dele. */
export function originName(stops: readonly StopNearDto[]): string {
  const first = stops[0];
  if (!first) return "";
  return shortStopName(first.name);
}

export function nameSuggestions(stops: readonly StopNearDto[], destination: DestinationDto): string[] {
  const from = stops[0]?.neighborhood ?? originName(stops);
  const a = `${from} → ${destination.name}`;
  const b = `Pra ${destination.name}`;
  return a === b ? [a] : [a, b];
}

function newId(nickname: string, taken: readonly string[], now: number): string {
  const slug = fold(nickname)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const base = slug || "trajeto";
  if (!taken.includes(base)) return base;
  return `${base}-${now.toString(36)}`;
}

/** Monta o trajeto no formato guardado. `stops`: os pontos marcados, na ordem da lista. */
export function buildJourney(input: {
  nickname: string;
  stops: readonly StopNearDto[];
  destination: DestinationDto;
  off: readonly string[];
  takenIds: readonly string[];
  now: number;
  /**
   * Trajeto vindo do Explorar: a origem é o LUGAR de lá, com o raio em que ele procurou pontos.
   * Os pontos de embarque não são fixados: o servidor os acha de novo a cada consulta, como no Explorar.
   */
  place?: { name: string; lat: number; lng: number; radiusM: number };
}): SavedJourney {
  const first = input.stops[0]!;
  const origin = input.place
    ? { name: input.place.name, lat: input.place.lat, lng: input.place.lng, stopIds: [] }
    : { name: originName(input.stops), lat: first.lat, lng: first.lng, stopIds: input.stops.map((s) => s.id) };
  return {
    id: newId(input.nickname, input.takenIds, input.now),
    nickname: input.nickname.trim(),
    origin,
    destination: { name: input.destination.name, lat: input.destination.lat, lng: input.destination.lng },
    destinationRadiusM: DESTINATION_RADIUS_M,
    myLines: linesOf(input.destination)
      .map((l) => l.number)
      .filter((n) => !input.off.includes(n)),
    ...(input.place ? { originRadiusM: input.place.radiusM } : {}),
  };
}
