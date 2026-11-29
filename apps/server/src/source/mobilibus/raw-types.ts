/**
 * Formato CRU da API da Mobilibus, como chega. Só o adaptador conhece estes tipos.
 * Campos que não usamos (como `shape`) nem são declarados.
 */

export interface RawRoute {
  routeId: number;
  shortName: string;
  longName: string;
  color?: string;
  textColor?: string;
}

export interface RawTimetableDeparture {
  /** "HH:MM"; pode passar de 24. */
  dep: string;
  arr: string;
  seq: number;
}

export interface RawTimetableService {
  serviceId: number;
  desc: string;
  /** 7 posições, domingo primeiro. */
  days: boolean[];
  departures: RawTimetableDeparture[];
}

export interface RawTimetableDirection {
  directionId: number;
  desc: string;
  services: RawTimetableService[];
}

export interface RawTimetableTrip {
  tripId: number;
  tripDesc: string;
  directionId: number;
  seq: number;
}

/** `timetable` devolve uma lista; vazia quando o `route_id` não existe. */
export interface RawTimetableRoute {
  routeId: number;
  shortName: string;
  longName: string;
  timetable: {
    directions: RawTimetableDirection[];
    trips: RawTimetableTrip[];
  };
}

export interface RawTripStop {
  stopId: number;
  lat: number;
  lng: number;
  name: string;
  /** Segundos desde o início da viagem. */
  int: number;
  wait: number;
}

export interface RawTripVehicle {
  vehicleId: string;
  /** Termina em "Z", mas é hora local de Brasília. */
  positionTime: string;
  lat: number;
  lng: number;
  percTravelled: number;
  heading: number;
  /** "HH:MM". */
  startTime: string;
  delay: number;
  seq: number;
}

export interface RawTripService {
  name: string;
  days: boolean[];
  departures: string[];
}

export interface RawTripDetails {
  tripName: string;
  routeName: string;
  tzOffset?: number;
  services: RawTripService[];
  stops: RawTripStop[];
  vehicles: RawTripVehicle[];
}

export interface RawDeparture {
  tripFeedId: string;
  /** "HH:MM:SS". */
  time: string;
  nextDay: boolean;
  wa?: boolean;
  extra?: boolean;
  // Só nas partidas com carro de verdade:
  vehicleId?: string;
  gpsTime?: string;
  positionAge?: number;
  bearing?: number;
  stopSequence?: number;
  delay?: number;
}

export interface RawDeparturesTrip {
  tripId: number;
  headsign: string;
  directionId: number;
  routeId: number;
  shortName: string;
  longName: string;
  color?: string;
  stopSequence: number;
  departures: RawDeparture[];
}

export interface RawDeparturesResponse {
  stopName: string;
  /** Hora do servidor, em milissegundos desde a época (UTC de verdade). */
  time: number;
  tzOffset?: number;
  trips: RawDeparturesTrip[];
}
