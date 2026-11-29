/**
 * A regra de bairro: o nome de um ponto da Mobilibus é um endereço de geocodificação
 * ("Rua X 10-20 - Santa Luzia Juiz de Fora - MG 36000-000 Brasil"), não um bairro.
 * Esta é a ÚNICA função que tira bairro e logradouro desse texto; as três rotas
 * (`stops/near`, `destinations`, `places/search`) usam só ela.
 *
 * Níveis (o primeiro que der resultado vale):
 *  1. o texto entre " - " e " Juiz de Fora", se não for número, não começar com
 *     dígito, não for sigla de rodovia ("MG-353") nem parecer um logradouro;
 *  2. o texto entre o número do endereço e "Juiz de Fora" ("5358 Santa Luzia Juiz de Fora");
 *  3. sem bairro (`null`); quem chama decide usar a rua.
 */

export interface ParsedStopName {
  /** Bairro como escrito no nome do ponto (sem normalizar), ou `null`. */
  neighborhood: string | null;
  /** Qual nível achou o bairro; `null` quando não achou. */
  level: 1 | 2 | null;
  /** Logradouro sem o número ("Avenida Barão do Rio Branco"), ou `null`. */
  street: string | null;
}

const CITY = /\s+Juiz de Fora\b/i;
/**
 * " - Bairro Juiz de Fora": o bairro não tem hífen dentro, então pega o último trecho.
 * Extensão à regra do documento: quando a cidade foi omitida, o bairro vem antes de
 * "MG" (" - Barreira do Triunfo MG Brasil"); o geocodificador faz isso em ~800 pontos.
 */
const LEVEL_1 = /\s-\s+([^-]+?)\s+(?:Juiz de Fora|MG)\b/;
/** Último número de endereço seguido de texto que não começa com dígito. */
const LEVEL_2 = /^(.*)\s\d+(?:-\d+)?\s+(\D.*)$/;
const ROAD_CODE = /^[A-Za-z]{2,3}[\s-]?\d+\b/;
const ONLY_NUMBER = /^\d+(?:-\d+)?$/;
const HAS_NUMBER_TOKEN = /(?:^|\s)\d+(?:-\d+)?(?:\s|$)/;
const LOOKS_LIKE_STREET =
  /^(?:rua|r\.?|avenida|av\.?|travessa|tv\.?|estrada|rodovia|praça|pça\.?|alameda|beco|largo)\s/i;

/** Termina em "de"/"do"/"da": era um nome com "Juiz de Fora" dentro ("Universidade Federal de Juiz de Fora"). */
const DANGLING_PREPOSITION = /\s(?:de|do|da|dos|das)$/i;
const GENERIC_STREET = new Set(["rua", "r", "av", "avenida", "estrada", "rodovia", "mg", "br", "travessa", "praca", "via"]);

function acceptableNeighborhood(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (DANGLING_PREPOSITION.test(t) || /^(?:de|do|da|dos|das)\s/i.test(t) || /\s-\s/.test(t)) return false;
  if (/^\d/.test(t) || ONLY_NUMBER.test(t)) return false;
  if (ROAD_CODE.test(t)) return false;
  if (HAS_NUMBER_TOKEN.test(t)) return false;
  if (LOOKS_LIKE_STREET.test(t)) return false;
  return true;
}

/** Tira espaços repetidos e pontuação solta das pontas. */
function tidy(text: string): string {
  return text.replace(/\s+/g, " ").replace(/^[\s,.\-]+|[\s,.\-]+$/g, "");
}

function extractStreet(name: string): string | null {
  const beforeCity = name.split(CITY)[0] ?? name;
  const segments = beforeCity.split(/\s-\s/);
  // O logradouro é o primeiro trecho que traz o número do endereço; senão, o primeiro.
  const segment = segments.find((s) => /\s\d/.test(s)) ?? segments[0] ?? "";
  const cut = segment.search(/\s\d|\sMG\b/);
  const street = tidy(cut >= 0 ? segment.slice(0, cut) : segment);
  if (!street || GENERIC_STREET.has(normalizeText(street))) return null;
  return street;
}

export function parseStopName(name: string): ParsedStopName {
  const street = extractStreet(name);

  const l1 = LEVEL_1.exec(name);
  if (l1?.[1] && acceptableNeighborhood(l1[1])) {
    return { neighborhood: tidy(l1[1]), level: 1, street };
  }

  const cityAt = name.search(CITY);
  if (cityAt > 0) {
    const l2 = LEVEL_2.exec(name.slice(0, cityAt));
    if (l2?.[2] && acceptableNeighborhood(tidy(l2[2]))) {
      return { neighborhood: tidy(l2[2]), level: 2, street };
    }
  }

  return { neighborhood: null, level: null, street };
}

/** Sem acento, sem caixa, espaços únicos, sem pontuação solta: a chave para agrupar e buscar. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,;:()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ABBREVIATIONS: Record<string, string> = {
  r: "rua",
  av: "avenida",
  tv: "travessa",
  dr: "doutor",
  dra: "doutora",
  prof: "professor",
  pca: "praca",
  pc: "praca",
  cel: "coronel",
};

/** Chave de logradouro: como `normalizeText`, com "R." = "Rua", "Av" = "Avenida", etc. */
export function normalizeStreet(text: string): string {
  return normalizeText(text)
    .split(" ")
    .map((w) => ABBREVIATIONS[w] ?? w)
    .join(" ");
}

/**
 * Chave de um logradouro para agrupar pontos. Ruas de nome curto ("Rua A", "R. IV") se
 * repetem em vários bairros: entram na chave junto com o bairro, e sem bairro não agrupam.
 */
export function streetGroupKey(street: string, neighborhoodKey: string | null): string | null {
  const key = normalizeStreet(street);
  if (!key) return null;
  const lastWord = key.split(" ").at(-1) ?? "";
  if (lastWord.length > 2) return key;
  return neighborhoodKey ? `${key} (${neighborhoodKey})` : null;
}

/**
 * Escolhe a grafia a mostrar entre as que foram vistas para a mesma chave: a mais
 * frequente, preferindo a que tem acento e a que não está abreviada.
 */
export function pickDisplayForm(forms: Map<string, number>, isFull: (form: string) => boolean): string {
  let best = "";
  let bestScore: [number, number, number] = [-1, -1, -1];
  for (const [form, count] of forms) {
    const score: [number, number, number] = [
      /[^\u0000-\u007f]/.test(form) ? 1 : 0,
      isFull(form) ? 1 : 0,
      count,
    ];
    const better =
      score[0] !== bestScore[0]
        ? score[0] > bestScore[0]
        : score[1] !== bestScore[1]
          ? score[1] > bestScore[1]
          : score[2] !== bestScore[2]
            ? score[2] > bestScore[2]
            : form < best;
    if (better) {
      best = form;
      bestScore = score;
    }
  }
  return best;
}
