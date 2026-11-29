/**
 * Aquecimento do cache: percorre linhas -> tabelas -> viagens (lista de pontos)
 * pela fonte, que já cuida da fila e do cache em disco. Sem nada de Node aqui:
 * recebe a fonte, o armazenamento, o relógio e a saída, para testar sem rede.
 */

import type { CacheStore } from "../cache/cache-store.ts";
import { loadStopIndexFromCache } from "../journeys/stop-index.ts";
import { DEFAULT_LONG_TTL_MS } from "../source/mobilibus/config.ts";
import type { MobilibusSource } from "../source/mobilibus/source.ts";

export interface WarmupOptions {
  maxErrors: number;
  /** Para depois de N chamadas reais à base. */
  maxCalls?: number;
  /** Só estas linhas, pelo número (`shortName`). */
  routes?: string[];
  dryRun?: boolean;
  /** Validade do cache longo. Padrão: a mesma da fonte. */
  longTtlMs?: number;
}

export interface WarmupDeps {
  source: MobilibusSource;
  store: CacheStore;
  now: () => number;
  out: (line: string) => void;
  options: WarmupOptions;
}

export interface WarmupSummary {
  exitCode: number;
  routes: number;
  timetables: number;
  trips: number;
  stops: number;
  calls: number;
  fromCache: number;
  failures: string[];
  elapsedMs: number;
  /** Onde parou, quando não terminou. */
  stoppedAt?: string;
}

function emptySummary(): WarmupSummary {
  return {
    exitCode: 0,
    routes: 0,
    timetables: 0,
    trips: 0,
    stops: 0,
    calls: 0,
    fromCache: 0,
    failures: [],
    elapsedMs: 0,
  };
}

export async function runWarmup(deps: WarmupDeps): Promise<WarmupSummary> {
  const { source, store, now, out, options } = deps;
  const ttl = options.longTtlMs ?? DEFAULT_LONG_TTL_MS;
  const started = now();
  const summary = emptySummary();
  let streak = 0;
  let halted = false;

  async function isFresh(key: string): Promise<boolean> {
    try {
      const entry = await store.get(key);
      if (!entry) return false;
      const age = now() - entry.storedAt;
      return age >= 0 && age < ttl;
    } catch {
      return false;
    }
  }

  if (options.dryRun) return dryRun(deps, isFresh, started);

  /** Busca um item pela fonte. `undefined` quando parou ou falhou. */
  async function fetchOne<T>(
    key: string,
    label: string,
    load: () => Promise<{ data: T; stale: boolean }>,
  ): Promise<{ data: T } | undefined> {
    if (halted) return undefined;
    const fresh = await isFresh(key);
    if (!fresh && options.maxCalls !== undefined && summary.calls >= options.maxCalls) {
      halted = true;
      summary.stoppedAt = `limite de ${options.maxCalls} chamadas atingido antes de ${label}`;
      return undefined;
    }
    if (!fresh) summary.calls++;
    try {
      const result = await load();
      if (result.stale) throw new Error("a base falhou; só havia dado vencido");
      if (fresh) summary.fromCache++;
      streak = 0;
      if (!fresh && summary.calls % 20 === 0) {
        out(`  ... ${summary.calls} chamadas feitas, ${summary.fromCache} vindas do cache (${label})`);
      }
      return { data: result.data };
    } catch (error) {
      summary.failures.push(label);
      streak++;
      const reason = error instanceof Error ? error.message : String(error);
      out(`  falha em ${label}: ${reason}`);
      if (streak >= options.maxErrors) {
        halted = true;
        summary.exitCode = 1;
        summary.stoppedAt = `${streak} falhas seguidas, parou em ${label}`;
      }
      return undefined;
    }
  }

  const routesResult = await fetchOne("routes", "routes", () => source.routes());
  if (routesResult) {
    const wanted = options.routes ? new Set(options.routes) : undefined;
    const routes = routesResult.data.filter((r) => !wanted || wanted.has(r.number));
    if (wanted) {
      const found = new Set(routes.map((r) => r.number));
      const missing = [...wanted].filter((n) => !found.has(n));
      if (missing.length) out(`Linhas não encontradas: ${missing.join(", ")}`);
    }
    summary.routes = routes.length;
    out(`${routes.length} linhas para aquecer.`);
    const seenTrips = new Set<number>();
    for (const route of routes) {
      if (halted) break;
      const tt = await fetchOne(`timetable-${route.id}`, `timetable-${route.id} (linha ${route.number})`, () =>
        source.timetable(route.id),
      );
      if (!tt) continue;
      summary.timetables++;
      for (const trip of tt.data?.trips ?? []) {
        if (seenTrips.has(trip.id)) continue;
        seenTrips.add(trip.id);
        const td = await fetchOne(`trip-details-${trip.id}`, `trip-details-${trip.id} (linha ${route.number})`, () =>
          source.tripDetails(trip.id),
        );
        if (td) summary.trips++;
        if (halted) break;
      }
    }
  }

  summary.stops = (await loadStopIndexFromCache(store)).stopCount;
  summary.elapsedMs = now() - started;
  printSummary(out, summary);
  return summary;
}

async function dryRun(
  deps: WarmupDeps,
  isFresh: (key: string) => Promise<boolean>,
  started: number,
): Promise<WarmupSummary> {
  const { store, now, out, options } = deps;
  const summary = emptySummary();
  const notes: string[] = [];
  const routesEntry = await store.get("routes");
  if (await isFresh("routes")) summary.fromCache++;
  else summary.calls++;
  const routes = ((routesEntry?.value as { id: number; number: string }[] | undefined) ?? []).filter(
    (r) => !options.routes || options.routes.includes(r.number),
  );
  if (!routesEntry) notes.push("sem as linhas em cache: não dá para saber as tabelas nem as viagens");
  summary.routes = routes.length;
  const seen = new Set<number>();
  let unknownTables = 0;
  for (const route of routes) {
    const key = `timetable-${route.id}`;
    if (await isFresh(key)) summary.fromCache++;
    else summary.calls++;
    const entry = await store.get(key);
    if (!entry) {
      unknownTables++;
      continue;
    }
    summary.timetables++;
    const trips = (entry.value as { trips?: { id: number }[] } | null)?.trips ?? [];
    for (const t of trips) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (await isFresh(`trip-details-${t.id}`)) summary.fromCache++;
      else summary.calls++;
    }
  }
  summary.trips = seen.size;
  if (unknownTables) {
    notes.push(
      `${unknownTables} linhas sem tabela em cache: as viagens delas não dá para contar, então o número de chamadas é só um mínimo`,
    );
  }
  summary.stops = (await loadStopIndexFromCache(store)).stopCount;
  summary.elapsedMs = now() - started;
  out("Ensaio (--dry-run): nenhuma chamada à base foi feita.");
  out(`Chamadas que seriam feitas (mínimo): ${summary.calls}`);
  out(`Já no cache e dentro da validade: ${summary.fromCache}`);
  out(`Linhas: ${summary.routes}, tabelas em cache: ${summary.timetables}, viagens conhecidas: ${summary.trips}`);
  out(`Pontos distintos no índice: ${summary.stops}`);
  for (const n of notes) out(`Aviso: ${n}.`);
  return summary;
}

function printSummary(out: (line: string) => void, s: WarmupSummary): void {
  out("Resumo do aquecimento:");
  out(`  linhas: ${s.routes}`);
  out(`  tabelas: ${s.timetables}`);
  out(`  viagens: ${s.trips}`);
  out(`  pontos distintos no índice: ${s.stops}`);
  out(`  chamadas feitas: ${s.calls}`);
  out(`  vindas do cache: ${s.fromCache}`);
  out(`  falhas: ${s.failures.length}${s.failures.length ? ` (${s.failures.join(", ")})` : ""}`);
  out(`  tempo: ${(s.elapsedMs / 1000).toFixed(1)} s`);
  if (s.stoppedAt) out(`  parou: ${s.stoppedAt}`);
}
