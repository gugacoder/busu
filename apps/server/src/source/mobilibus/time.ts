import { MobilibusError } from "./errors.ts";

/** Fuso padrão de Juiz de Fora (Brasília), em horas em relação ao UTC. */
export const DEFAULT_UTC_OFFSET_HOURS = -3;

/**
 * "HH:MM" ou "HH:MM:SS" para segundos. A hora pode passar de 24 (a `timetable`
 * usa "24:25"); nesse caso o resultado passa de 86400.
 */
export function parseClockSeconds(text: string, endpoint: string): number {
  const match = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) {
    throw new MobilibusError("invalid-response", endpoint, `horário inválido: "${text}"`);
  }
  const [, h, m, s] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0);
}

/**
 * A base devolve hora local de Brasília com um "Z" no fim (ex.: "2026-11-28T20:27:11.000Z"),
 * que NÃO é UTC. Converte para o instante real, em ISO UTC.
 */
export function localStampToInstant(
  stamp: string,
  utcOffsetHours: number,
  endpoint: string,
): string {
  const wallClockAsUtc = Date.parse(stamp.endsWith("Z") ? stamp : `${stamp}Z`);
  if (Number.isNaN(wallClockAsUtc)) {
    throw new MobilibusError("invalid-response", endpoint, `data inválida: "${stamp}"`);
  }
  return new Date(wallClockAsUtc - utcOffsetHours * 3_600_000).toISOString();
}
