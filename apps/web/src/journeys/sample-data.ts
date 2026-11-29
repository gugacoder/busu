/*
  Respostas de exemplo no formato do contrato, para a vitrine e para os testes.
  Nada aqui vai para o app de verdade: quem importa é só a vitrine (desenvolvimento) e a pasta test/.
*/
import type {
  AlightStopDto,
  BoardingStopDto,
  JourneyDepartureDto,
  JourneyOptionDto,
  JourneyResponse,
  RealDepartureDto,
  TableDepartureDto,
} from "../api/journeys-types.ts";
import type { SavedJourney } from "./saved.ts";
import { clockHMS } from "./view.ts";

/** 28/11/2026, 13:58:20 em Juiz de Fora. */
export const SAMPLE_NOW = Date.parse("2026-11-28T16:58:20.000Z");

const iso = (ms: number) => new Date(ms).toISOString();
/** Instante de hoje (no dia de SAMPLE_NOW) a partir de "HH:MM" local; `dayOffset` 1 = amanhã. */
export function at(hhmm: string, dayOffset = 0): number {
  const [h, m] = hhmm.split(":").map(Number);
  return Date.parse("2026-11-28T03:00:00.000Z") + ((h ?? 0) * 60 + (m ?? 0)) * 60_000 + dayOffset * 86_400_000;
}

let feed = 0;
export function tableDep(atMs: number, tomorrow = false, tripId = 1): TableDepartureDto {
  return { kind: "table", tripId, feedId: `f${++feed}`, at: iso(atMs), clock: clockHMS(atMs), tomorrow };
}
export function realDep(
  atMs: number,
  o: { stopsAway: number; gpsAtMs: number; generatedAt?: number; vehicleId?: string; tripId?: number },
): RealDepartureDto {
  const generatedAt = o.generatedAt ?? SAMPLE_NOW;
  return {
    kind: "real",
    tripId: o.tripId ?? 1,
    feedId: `f${++feed}`,
    at: iso(atMs),
    clock: clockHMS(atMs),
    tomorrow: false,
    vehicleId: o.vehicleId ?? "912",
    stopsAway: o.stopsAway,
    atOrPastBoarding: o.stopsAway === 0,
    gpsAt: iso(o.gpsAtMs),
    gpsAgeSeconds: Math.round((generatedAt - o.gpsAtMs) / 1000),
  };
}

export const BOARDING: BoardingStopDto = {
  stopId: 28325262,
  name: "Rua Orlando Riani 336-584 - Filgueiras Juiz de Fora - MG",
  lat: -21.66901207,
  lng: -43.30947113,
  distanceFromOriginM: 0,
};
const RIO_BRANCO: AlightStopDto = {
  stopId: 28324577,
  name: "Av. Barão do Rio Branco 2004-2006 - Centro Juiz de Fora - MG",
  lat: -21.7612,
  lng: -43.3489,
  sequence: 43,
  distanceToDestinationM: 270,
};
const GETULIO: AlightStopDto = {
  stopId: 28324001,
  name: "Av. Getúlio Vargas 501-555 - Centro Juiz de Fora - MG",
  lat: -21.7598,
  lng: -43.3468,
  sequence: 57,
  distanceToDestinationM: 137,
};

export function option(o: {
  number: string;
  name: string;
  deps: JourneyDepartureDto[];
  alight?: AlightStopDto;
}): JourneyOptionDto {
  const alight = o.alight ?? RIO_BRANCO;
  const sorted = [...o.deps].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const today = sorted.filter((d) => !d.tomorrow);
  const tomorrow = sorted.filter((d) => d.tomorrow);
  return {
    id: `${o.number}:0:${BOARDING.stopId}`,
    routeId: 900000 + Number(o.number),
    routeNumber: o.number,
    routeName: o.name,
    color: "#000000",
    directionId: 0,
    boarding: BOARDING,
    alight,
    variants: [{ tripId: 1, headsign: o.name.toUpperCase(), boardingSequence: 10, alight, stopsToAlight: 33 }],
    hasRealVehicle: sorted.some((d) => d.kind === "real"),
    next: sorted[0] ?? null,
    following: sorted[1] ?? null,
    lastToday: today[today.length - 1] ?? null,
    firstTomorrow: today.length === 0 ? (tomorrow[0] ?? null) : null,
    today,
    tomorrow,
  };
}

export function response(
  options: JourneyOptionDto[],
  o: { generatedAt?: number; complete?: boolean; anyStale?: boolean; failedStops?: number[] } = {},
): JourneyResponse {
  const generatedAt = o.generatedAt ?? SAMPLE_NOW;
  const sorted = [...options].sort(
    (a, b) => (a.next ? Date.parse(a.next.at) : Infinity) - (b.next ? Date.parse(b.next.at) : Infinity),
  );
  return {
    generatedAt: iso(generatedAt),
    request: {
      from: { lat: BOARDING.lat, lng: BOARDING.lng },
      fromStops: [BOARDING.stopId],
      to: { lat: -21.75901604, lng: -43.34794617 },
      fromRadiusM: 400,
      toRadiusM: 400,
    },
    freshness: { oldestLiveAgeSeconds: 40, anyStale: o.anyStale ?? false },
    completeness: {
      complete: o.complete ?? true,
      missingTrips: o.complete === false ? 12 : 0,
      failedStops: o.failedStops ?? [],
      tripLimitReached: o.complete === false,
    },
    boarding: { used: options.length > 0 ? [BOARDING] : [], candidates: [] },
    options: sorted,
  };
}

const sec = (n: number) => n * 1000;

/** Longe ou no ponto: 151 e 105 com ônibus de verdade, 103 e 100 só de tabela. */
export function sampleReal(generatedAt = SAMPLE_NOW): JourneyResponse {
  return response(
    [
      option({
        number: "151",
        name: "Filgueiras",
        deps: [
          realDep(at("14:08"), { stopsAway: 5, gpsAtMs: generatedAt - sec(40), generatedAt }),
          tableDep(at("16:20")),
          tableDep(at("21:53")),
        ],
      }),
      option({
        number: "105",
        name: "Centro / Filgueiras",
        alight: GETULIO,
        deps: [
          realDep(at("14:16"), { stopsAway: 9, gpsAtMs: generatedAt - sec(25), generatedAt, vehicleId: "310" }),
          tableDep(at("15:30")),
        ],
      }),
      option({ number: "103", name: "Centro / Filgueiras", alight: GETULIO, deps: [tableDep(at("14:25")), tableDep(at("16:00"))] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("14:40")), tableDep(at("21:21"))] }),
    ],
    { generatedAt },
  );
}

/** Só tabela: o que a base respondeu no sábado às 21:24. */
export function sampleTable(generatedAt = at("21:24")): JourneyResponse {
  return response(
    [
      option({ number: "105", name: "Centro / Filgueiras", alight: GETULIO, deps: [tableDep(at("21:25")), tableDep(at("04:14", 1), true)] }),
      option({ number: "103", name: "Centro / Filgueiras", alight: GETULIO, deps: [tableDep(at("21:44"))] }),
      option({ number: "151", name: "Filgueiras", deps: [tableDep(at("21:53")), tableDep(at("05:18", 1), true)] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("05:31", 1), true)] }),
    ],
    { generatedAt },
  );
}

/** Acabou por hoje: só passagens de amanhã. */
export function sampleEnded(generatedAt = at("22:40")): JourneyResponse {
  return response(
    [
      option({ number: "105", name: "Centro / Filgueiras", alight: GETULIO, deps: [tableDep(at("04:14", 1), true)] }),
      option({ number: "151", name: "Filgueiras", deps: [tableDep(at("05:18", 1), true), tableDep(at("08:03", 1), true)] }),
      option({ number: "100", name: "Centro / Filgueiras", deps: [tableDep(at("05:31", 1), true)] }),
    ],
    { generatedAt },
  );
}

export const SAMPLE_JOURNEYS: SavedJourney[] = [
  {
    id: "descendo",
    nickname: "Descendo",
    // números escritos (e não BOARDING.lat): acesso a propriedade no topo do módulo impede o pacote de descartar isto
    origin: { name: "Rua Orlando Riani, 336", lat: -21.66901207, lng: -43.30947113, stopIds: [28325262] },
    destination: { name: "Centro", lat: -21.75901604, lng: -43.34794617 },
    destinationRadiusM: 400,
    myLines: ["151", "100"],
  },
  {
    id: "voltando",
    nickname: "Voltando",
    origin: { name: "Centro", lat: -21.75901604, lng: -43.34794617, stopIds: [] },
    destination: { name: "Filgueiras", lat: -21.66901207, lng: -43.30947113 },
    destinationRadiusM: 400,
    myLines: ["151", "100"],
  },
];
