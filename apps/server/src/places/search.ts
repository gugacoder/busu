/** `GET /api/places/search`: bairros, ruas e pontas de linha casados pelo nome, sem acento e sem caixa. */

import type { PlaceCatalog } from "./catalog.ts";
import type { PlaceKind, PlaceResultDto } from "./contract.ts";
import { normalizeStreet, normalizeText } from "./neighborhood.ts";

export const DEFAULT_SEARCH_LIMIT = 8;
export const MAX_SEARCH_LIMIT = 25;
export const MIN_QUERY_LENGTH = 2;

const KIND_ORDER: Record<PlaceKind, number> = { neighborhood: 0, street: 1, "line-end": 2 };

/** 0 = igual, 1 = começa com, 2 = alguma palavra começa com, 3 = contém; `null` = não casa. */
function matchScore(text: string, q: string): number | null {
  if (text === q) return 0;
  if (text.startsWith(q)) return 1;
  if (text.includes(` ${q}`)) return 2;
  if (text.includes(q)) return 3;
  return null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function searchPlaces(catalog: PlaceCatalog, rawQuery: string, limit: number): PlaceResultDto[] {
  const q = normalizeText(rawQuery);
  const qStreet = normalizeStreet(rawQuery);
  if (q.length < MIN_QUERY_LENGTH) return [];

  interface Candidate {
    score: number;
    /** Ordem do tipo; a ponta de linha cujo nome COMEÇA com o texto passa à frente da rua. */
    rank: number;
    size: number;
    result: PlaceResultDto;
  }
  const found: Candidate[] = [];

  const neighborhoods = catalog.neighborhoods();
  for (const group of neighborhoods.values()) {
    const score = matchScore(group.key, q);
    if (score === null) continue;
    found.push({
      score,
      rank: KIND_ORDER.neighborhood,
      size: group.stopIds.length,
      result: {
        kind: "neighborhood",
        name: group.name,
        subtitle: `bairro · ${plural(group.stopIds.length, "ponto", "pontos")}`,
        lat: group.representative.lat,
        lng: group.representative.lng,
      },
    });
  }

  for (const street of catalog.streets().values()) {
    const score = [matchScore(street.key, q), matchScore(street.key, qStreet)]
      .filter((s): s is number => s !== null)
      .sort((a, b) => a - b)[0];
    if (score === undefined) continue;
    const where = street.topNeighborhoodKey ? neighborhoods.get(street.topNeighborhoodKey)?.name : undefined;
    found.push({
      score,
      rank: KIND_ORDER.street,
      size: street.stopIds.length,
      result: {
        kind: "street",
        name: street.name,
        subtitle: where ? `rua · ${where}` : "rua",
        lat: street.representative.lat,
        lng: street.representative.lng,
      },
    });
  }

  for (const end of catalog.lineEnds()) {
    let best: { score: number; display: string } | undefined;
    for (const field of end.fields) {
      const score = matchScore(field.text, q);
      if (score !== null && (!best || score < best.score)) best = { score, display: field.display };
    }
    if (!best) continue;
    found.push({
      score: best.score,
      rank: best.score <= 1 ? KIND_ORDER.street - 0.5 : KIND_ORDER["line-end"],
      size: 0,
      result: {
        kind: "line-end",
        name: best.display,
        // o lugar do ponto terminal separa as duas pontas da mesma linha
        subtitle: `${end.line.number ? `ponta da linha ${end.line.number}` : "ponta de linha"} · ${catalog.labelOf(end.stop)}`,
        lat: end.stop.lat,
        lng: end.stop.lng,
      },
    });
  }

  const seen = new Set<string>();
  return found
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.rank - b.rank ||
        b.size - a.size ||
        a.result.name.localeCompare(b.result.name, "pt-BR") ||
        a.result.subtitle.localeCompare(b.result.subtitle, "pt-BR"),
    )
    .map((c) => c.result)
    .filter((r) => {
      const key = `${r.kind}|${r.name}|${r.subtitle}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}
