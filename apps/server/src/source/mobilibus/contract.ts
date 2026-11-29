/**
 * Contrato do NOSSO app para dados de ônibus. O resto do app só conhece estes tipos.
 *
 * Convenções:
 * - horários do dia são segundos desde a meia-noite local (Brasília);
 * - instantes são strings ISO 8601 em UTC de verdade;
 * - posições de ponto (`sequence`) são base 1.
 */

export interface Route {
  /** Id interno da base. NÃO é o número da linha. */
  id: number;
  /** Número da linha, como o passageiro conhece (`shortName`). */
  number: string;
  name: string;
  color: string;
  textColor: string;
}

export interface TimetableDeparture {
  departureSeconds: number;
  /** Pode passar de 86400 (chegada depois da meia-noite). */
  arrivalSeconds: number;
  /** Aponta para `TimetableTrip.variant`. */
  variant: number;
}

export interface TimetableService {
  id: number;
  name: string;
  /** 7 posições, domingo primeiro. */
  days: boolean[];
  departures: TimetableDeparture[];
}

export interface TimetableDirection {
  directionId: number;
  label: string;
  services: TimetableService[];
}

export interface TimetableTrip {
  id: number;
  name: string;
  directionId: number;
  variant: number;
}

export interface RouteTimetable {
  routeId: number;
  routeNumber: string;
  routeName: string;
  directions: TimetableDirection[];
  trips: TimetableTrip[];
}

export interface Stop {
  id: number;
  name: string;
  lat: number;
  lng: number;
  /** Posição na viagem, base 1. */
  sequence: number;
  secondsFromStart: number;
  waitSeconds: number;
}

export interface VehiclePosition {
  vehicleId: string;
  /** Instante do GPS, em UTC de verdade. */
  positionAt: string;
  lat: number;
  lng: number;
  percentTravelled: number;
  heading: number;
  scheduledStartSeconds: number;
  /** Positivo = atrasado. */
  delaySeconds: number;
  /** Posição (base 1) do PRÓXIMO ponto do carro. */
  nextStopSequence: number;
}

export interface TripService {
  name: string;
  days: boolean[];
  departureSeconds: number[];
}

/** Uma viagem (variante de uma linha e sentido). Não traz o traçado. */
export interface Trip {
  id: number;
  name: string;
  routeName: string;
  stops: Stop[];
  services: TripService[];
  vehicles: VehiclePosition[];
}

export interface RealVehicle {
  vehicleId: string;
  /** Instante do GPS, em UTC de verdade. */
  gpsAt: string;
  /** Idade do GPS na hora em que a base respondeu. Não vale depois. */
  positionAgeSeconds: number;
  bearing: number;
  /** Posição (base 1) do PRÓXIMO ponto do carro, na lista da viagem. */
  nextStopSequence: number;
  delaySeconds: number;
}

export interface StopDeparture {
  feedId: string;
  /** `real` = tem carro de verdade; `table` = só tabela. */
  kind: "real" | "table";
  /** Segundos desde a meia-noite, sempre em 0..86399. */
  secondsOfDay: number;
  /** A passagem é de amanhã (inclui horários depois da meia-noite). */
  nextDay: boolean;
  vehicle: RealVehicle | null;
}

export interface TripDepartures {
  tripId: number;
  headsign: string;
  directionId: number;
  routeId: number;
  routeNumber: string;
  routeName: string;
  color: string;
  /** Posição (base 1) do ponto consultado na lista de pontos da viagem. */
  stopSequence: number;
  departures: StopDeparture[];
}

export interface StopDepartures {
  stopName: string;
  /** Hora em que a base respondeu (UTC de verdade). */
  serverTime: string;
  trips: TripDepartures[];
}
