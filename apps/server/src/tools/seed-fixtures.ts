/** Grava no cache as respostas reais de `test/fixtures/mobilibus/`, com as chaves da fonte. */

import { readdirSync, readFileSync } from "node:fs";
import type { CacheStore } from "../cache/cache-store.ts";
import { mapRoutes, mapTimetable, mapTripDetails } from "../source/mobilibus/mappers.ts";

export const FIXTURES_DIR = new URL("../../test/fixtures/mobilibus/", import.meta.url);

/** Devolve quantas entradas gravou. Ignora tabela vazia (`timetable-route-*-empty`). */
export async function seedFixtures(store: CacheStore, now: number, dir: URL = FIXTURES_DIR): Promise<number> {
  const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  let count = 0;
  const put = async (key: string, value: unknown) => {
    await store.set(key, { value, storedAt: now });
    count++;
  };
  const names = readdirSync(dir);
  if (names.includes("routes.json")) await put("routes", mapRoutes(read("routes.json")));
  for (const name of names) {
    const table = /^timetable-(\d+)\.json$/.exec(name);
    if (table) {
      const mapped = mapTimetable(read(name));
      if (mapped) await put(`timetable-${table[1]}`, mapped);
      continue;
    }
    const trip = /^trip-details-(\d+)\.json$/.exec(name);
    if (trip) await put(`trip-details-${trip[1]}`, mapTripDetails(read(name), Number(trip[1])));
  }
  return count;
}
