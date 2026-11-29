/*
  Lugares guardados com nome ("Casa", "Trabalho"). A cópia de trabalho mora no aparelho (localStorage);
  com sessão, a verdade é a conta no servidor (src/account/sync.ts). Aparecem
  primeiro nas sugestões das caixas de endereço. O nome é a identidade: guardar outro lugar com
  o mesmo nome troca o lugar.
*/
import { fold } from "../journeys/draft.ts";
import type { Place } from "../journeys/explore.ts";
import { touchLocal } from "../lib/local-changes.ts";
import { createStore, useStore } from "../lib/store.ts";

export const SAVED_PLACES_KEY = "busu:lugares";
export const SAVED_NAME_MAX = 30;
/** Os nomes que a tela oferece com um toque. */
export const SAVED_NAME_HINTS = ["Casa", "Trabalho"] as const;

export type SavedPlace = Place;

/** Só avisa as telas de que a lista mudou; a lista em si é sempre lida do armazenamento. */
const changes = createStore(0);

export function readSavedPlaces(): SavedPlace[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SAVED_PLACES_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is SavedPlace =>
          typeof p === "object" && p !== null && typeof p.name === "string" && p.name.trim() !== "" && Number.isFinite(p.lat) && Number.isFinite(p.lng),
      )
      .map((p) => ({ name: p.name, lat: p.lat, lng: p.lng }));
  } catch {
    return [];
  }
}

function write(list: SavedPlace[]): SavedPlace[] {
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(list));
  } catch {
    // sem armazenamento: não há onde guardar; a tela segue com o que tinha
  }
  changes.set(changes.get() + 1);
  touchLocal();
  return readSavedPlaces();
}

/** Troca a lista inteira pela que veio da conta (sem avisar a sincronização: ela é quem chama). */
export function replaceSavedPlaces(list: readonly SavedPlace[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(SAVED_PLACES_KEY);
    else localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(list));
  } catch {
    // sem armazenamento: vale o que a tela já tinha
  }
  changes.set(changes.get() + 1);
}

const sameName = (a: string, b: string) => fold(a) === fold(b);
export const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, SAVED_NAME_MAX);

/** Guarda o lugar com o nome. Se o nome já existe, o lugar dele passa a ser este. */
export function savePlace(name: string, at: { lat: number; lng: number }): SavedPlace[] {
  const clean = cleanName(name);
  if (clean === "") return readSavedPlaces();
  const place = { name: clean, lat: at.lat, lng: at.lng };
  const list = readSavedPlaces();
  const i = list.findIndex((p) => sameName(p.name, clean));
  return write(i < 0 ? [...list, place] : list.map((p, j) => (j === i ? place : p)));
}

/** Troca o nome. Se o nome novo já é de outro lugar guardado, não mexe em nada. */
export function renameSavedPlace(from: string, to: string): SavedPlace[] {
  const clean = cleanName(to);
  const list = readSavedPlaces();
  if (clean === "" || list.some((p) => sameName(p.name, clean) && !sameName(p.name, from))) return list;
  return write(list.map((p) => (sameName(p.name, from) ? { ...p, name: clean } : p)));
}

export function removeSavedPlace(name: string): SavedPlace[] {
  return write(readSavedPlaces().filter((p) => !sameName(p.name, name)));
}

/** O lugar guardado nesta coordenada, se houver. */
export function savedAt(list: readonly SavedPlace[], at: { lat: number; lng: number } | null): SavedPlace | null {
  if (!at) return null;
  return list.find((p) => p.lat === at.lat && p.lng === at.lng) ?? null;
}

/** Os guardados cujo nome contém o texto (sem acento e sem caixa); texto vazio devolve todos. */
export function matchSaved(list: readonly SavedPlace[], text: string): SavedPlace[] {
  const wanted = fold(text);
  return wanted === "" ? [...list] : list.filter((p) => fold(p.name).includes(wanted));
}

/** A lista, viva: a tela redesenha quando alguém guarda, renomeia ou remove. */
export function useSavedPlaces(): SavedPlace[] {
  useStore(changes);
  return readSavedPlaces();
}
