/** Do formato cru do Photon para o nosso contrato: só Juiz de Fora, uma sugestão por rua, o bairro sempre à vista. */

import { JF_BBOX, JF_CITY } from "./config.ts";
import type { GeocodeKind, GeocodePlace } from "./contract.ts";
import { PhotonError } from "./errors.ts";
import type { RawPhotonFeature, RawPhotonProperties, RawPhotonResponse } from "./raw-types.ts";

/** Trechos da mesma rua (mesmo nome) a até esta distância um do outro são a mesma rua. */
export const SAME_STREET_GAP_M = 300;

/** Sem acento e sem caixa, para comparar nomes. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const clean = (text: string | undefined): string => (typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "");
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

function boxOf(p: RawPhotonProperties, lat: number, lng: number): Box {
  const e = p.extent;
  if (Array.isArray(e) && e.length === 4 && e.every((n) => typeof n === "number" && Number.isFinite(n))) {
    const [lng1, lat1, lng2, lat2] = e as [number, number, number, number];
    return { west: Math.min(lng1, lng2), east: Math.max(lng1, lng2), south: Math.min(lat1, lat2), north: Math.max(lat1, lat2) };
  }
  return { west: lng, east: lng, south: lat, north: lat };
}

/** A menor distância entre duas caixas, em metros (0 quando se tocam). */
function gapM(a: Box, b: Box): number {
  const dLng = Math.max(0, a.west - b.east, b.west - a.east);
  const dLat = Math.max(0, a.south - b.north, b.south - a.north);
  const midLat = ((a.south + a.north + b.south + b.north) / 4) * (Math.PI / 180);
  return Math.hypot(dLng * 111_320 * Math.cos(midLat), dLat * 110_540);
}

const WAY_WORDS: readonly (readonly [RegExp, string])[] = [
  [/^(avenida|av\.?) /, "avenida"],
  [/^(rua|r\.) /, "rua"],
  [/^estrada /, "estrada"],
  [/^(travessa|tv\.?) /, "travessa"],
  [/^(praca|pc\.?) /, "praça"],
  [/^(rodovia |br-|mg-|lmg-)/, "rodovia"],
  [/^alameda /, "alameda"],
  [/^ladeira /, "ladeira"],
  [/^largo /, "largo"],
  [/^beco /, "beco"],
  [/^viela /, "viela"],
  [/^(acesso|entrada|saida) /, "acesso"],
];

/** "avenida", "estrada", "travessa"…: sai do próprio nome; sem pista, é "rua". */
function wayWord(name: string): string {
  const key = fold(name) + " ";
  return WAY_WORDS.find(([pattern]) => pattern.test(key))?.[1] ?? "rua";
}

const PLACE_LABELS: Readonly<Record<string, string>> = {
  "amenity:bus_station": "terminal de ônibus",
  "amenity:hospital": "hospital",
  "amenity:clinic": "clínica",
  "amenity:doctors": "consultório",
  "amenity:pharmacy": "farmácia",
  "amenity:school": "escola",
  "amenity:kindergarten": "creche",
  "amenity:college": "faculdade",
  "amenity:university": "universidade",
  "amenity:bank": "banco",
  "amenity:police": "polícia",
  "amenity:fire_station": "bombeiros",
  "amenity:townhall": "prefeitura",
  "amenity:courthouse": "fórum",
  "amenity:post_office": "correios",
  "amenity:place_of_worship": "igreja ou templo",
  "amenity:restaurant": "restaurante",
  "amenity:fast_food": "lanchonete",
  "amenity:cafe": "café",
  "amenity:bar": "bar",
  "amenity:fuel": "posto de combustível",
  "amenity:marketplace": "mercado",
  "amenity:theatre": "teatro",
  "amenity:cinema": "cinema",
  "amenity:library": "biblioteca",
  "amenity:parking": "estacionamento",
  "shop:supermarket": "supermercado",
  "shop:mall": "shopping",
  "shop:bakery": "padaria",
  "leisure:park": "parque",
  "leisure:stadium": "estádio",
  "leisure:sports_centre": "clube ou ginásio",
  "tourism:museum": "museu",
  "tourism:hotel": "hotel",
  "tourism:attraction": "ponto turístico",
  "railway:station": "estação",
  "highway:bus_stop": "ponto de ônibus",
  "aeroway:aerodrome": "aeroporto",
  "landuse:cemetery": "cemitério",
};
const KEY_LABELS: Readonly<Record<string, string>> = { shop: "loja", office: "escritório", building: "prédio" };
/** O mesmo valor sob outra chave ("building=school" em vez de "amenity=school") diz a mesma coisa. */
const VALUE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PLACE_LABELS).map(([tag, label]) => [tag.slice(tag.indexOf(":") + 1), label]),
);

function placeLabel(p: RawPhotonProperties): string {
  return PLACE_LABELS[`${p.osm_key}:${p.osm_value}`] ?? VALUE_LABELS[p.osm_value ?? ""] ?? KEY_LABELS[p.osm_key ?? ""] ?? "lugar";
}

/** Tipos que não servem de origem nem de destino: a cidade inteira, o estado, o país. */
const TOO_BIG = new Set(["city", "county", "state", "country"]);
const NEIGHBORHOOD_TYPES = new Set(["district", "locality"]);
const SMALL_TOWN = new Set(["village", "hamlet", "isolated_dwelling"]);

function inJuizDeFora(p: RawPhotonProperties, lat: number, lng: number): boolean {
  if (lat < JF_BBOX.south || lat > JF_BBOX.north || lng < JF_BBOX.west || lng > JF_BBOX.east) return false;
  const city = fold(clean(p.city));
  const wanted = fold(JF_CITY);
  // sem cidade (acontece na zona rural), vale o município
  return city === wanted || (city === "" && fold(clean(p.county)) === wanted);
}

interface Candidate {
  kind: GeocodeKind;
  title: string;
  /** O tipo, em palavras ("rua", "terminal de ônibus"). */
  label: string;
  /** Linha do meio do subtítulo de um lugar: a rua dele. */
  street: string;
  district: string;
  lat: number;
  lng: number;
  box: Box;
}

function candidateOf(feature: RawPhotonFeature): Candidate | null {
  const p = feature.properties;
  const coords = feature.geometry?.coordinates;
  if (typeof p !== "object" || p === null || !Array.isArray(coords)) return null;
  const [lng, lat] = coords;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!inJuizDeFora(p, lat, lng) || TOO_BIG.has(p.type ?? "")) return null;

  const name = clean(p.name);
  const street = clean(p.street);
  const number = clean(p.housenumber);
  const district = clean(p.district) || clean(p.locality);
  const base = { district, lat, lng, box: boxOf(p, lat, lng) };

  if (p.type === "street") {
    if (name === "") return null;
    return { ...base, kind: "street", title: name, label: wayWord(name), street: "" };
  }
  if (NEIGHBORHOOD_TYPES.has(p.type ?? "") || (p.osm_key === "place" && p.type !== "house")) {
    if (name === "") return null;
    const label = SMALL_TOWN.has(p.osm_value ?? "") ? "povoado" : "bairro";
    // o "bairro" de um bairro é ele mesmo: só entra quando diz outra coisa
    return { ...base, kind: "neighborhood", title: name, label, street: "", district: fold(district) === fold(name) ? "" : district };
  }
  if (name !== "") {
    // a rua que só repete o nome do lugar ("Acesso Rodoviária…") não ajuda: fica de fora
    const echo = street !== "" && fold(street).includes(fold(name));
    const where = street === "" || echo ? "" : number === "" ? street : `${street}, ${number}`;
    return { ...base, kind: "place", title: name, label: placeLabel(p), street: where };
  }
  if (street !== "") {
    return { ...base, kind: "address", title: number === "" ? street : `${street}, ${number}`, label: "endereço", street: "" };
  }
  return null;
}

/** Os bairros de uma rua, o mais citado primeiro; a grafia que mais aparece vence ("Centro", não "centro"). */
function districtsOf(members: readonly Candidate[]): string {
  const groups = new Map<string, Map<string, number>>();
  for (const m of members) {
    if (m.district === "") continue;
    const key = fold(m.district);
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(m.district, (spellings.get(m.district) ?? 0) + 1);
    groups.set(key, spellings);
  }
  const total = (s: Map<string, number>) => [...s.values()].reduce((a, b) => a + b, 0);
  const names = [...groups.values()]
    .sort((a, b) => total(b) - total(a))
    .map((s) => [...s.entries()].sort((a, b) => b[1] - a[1])[0]![0]);
  if (names.length <= 2) return names.join(" e ");
  return `${names[0]}, ${names[1]} e outros`;
}

const subtitleOf = (parts: readonly string[]) => parts.filter((s) => s !== "").join(" · ");

/** Uma rua vem em trechos: junta os de mesmo nome que se tocam (ou quase) e fica com o trecho do meio. */
function mergeStreet(members: readonly Candidate[]): GeocodePlace {
  const first = members[0]!;
  const west = Math.min(...members.map((m) => m.box.west));
  const east = Math.max(...members.map((m) => m.box.east));
  const south = Math.min(...members.map((m) => m.box.south));
  const north = Math.max(...members.map((m) => m.box.north));
  const mid = { lat: (south + north) / 2, lng: (west + east) / 2 };
  const far = (m: Candidate) => Math.hypot(m.lat - mid.lat, m.lng - mid.lng);
  const middle = [...members].sort((a, b) => far(a) - far(b))[0]!;
  return {
    kind: "street",
    title: first.title,
    subtitle: subtitleOf([first.label, districtsOf(members)]),
    lat: round6(middle.lat),
    lng: round6(middle.lng),
  };
}

/**
 * A resposta do Photon no nosso contrato, na ordem em que ele a deu (o mais provável primeiro).
 * Lança `PhotonError("invalid-response")` quando o corpo não é o que se espera.
 */
export function mapPhotonSearch(raw: unknown): GeocodePlace[] {
  const features = (raw as RawPhotonResponse | null)?.features;
  if (typeof raw !== "object" || raw === null || !Array.isArray(features)) {
    throw new PhotonError("invalid-response", "resposta sem a lista de resultados");
  }

  // cada grupo vira uma sugestão; a posição do grupo é a do primeiro resultado dele
  const groups: Candidate[][] = [];
  for (const feature of features) {
    const c = candidateOf(feature);
    if (!c) continue;
    if (c.kind !== "street") {
      groups.push([c]);
      continue;
    }
    const key = fold(c.title);
    const touching = groups.filter(
      (g) => g[0]!.kind === "street" && fold(g[0]!.title) === key && g.some((m) => gapM(m.box, c.box) <= SAME_STREET_GAP_M),
    );
    const home = touching[0];
    if (!home) {
      groups.push([c]);
      continue;
    }
    home.push(c);
    // este trecho pode ser a ponte entre dois grupos que ainda não se tocavam
    for (const other of touching.slice(1)) {
      home.push(...other);
      groups.splice(groups.indexOf(other), 1);
    }
  }

  const seen = new Set<string>();
  const out: GeocodePlace[] = [];
  for (const g of groups) {
    const c = g[0]!;
    const place: GeocodePlace =
      c.kind === "street"
        ? mergeStreet(g)
        : { kind: c.kind, title: c.title, subtitle: subtitleOf([c.label, c.street, c.district]), lat: round6(c.lat), lng: round6(c.lng) };
    const key = `${place.kind}|${fold(place.title)}|${fold(place.subtitle)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(place);
  }
  return out;
}
