/*
  Tipos da resposta de GET /api/journeys.
  COPIADOS de apps/server/src/journeys/contract.ts (o contrato). Não edite aqui: mude lá e copie de novo.
  A explicação de cada campo está no comentário do topo daquele arquivo.
*/

export interface LatLngDto {
  lat: number;
  lng: number;
}

export interface StopRefDto {
  stopId: number;
  name: string;
  lat: number;
  lng: number;
}

export interface BoardingStopDto extends StopRefDto {
  /** Distância da origem (`from`); `null` quando o pedido veio só com `fromStops`. */
  distanceFromOriginM: number | null;
}

export interface CandidateStopDto {
  stopId: number;
  /** Do índice; se o ponto ainda não está em nenhuma viagem conhecida, o nome que a base deu. */
  name: string;
  /** `null` só quando o ponto (vindo de `fromStops`) ainda não está em nenhuma viagem conhecida. */
  lat: number | null;
  lng: number | null;
  distanceFromOriginM: number | null;
  /** `ok`: partidas ao vivo lidas agora; `stale`: dado guardado, a base falhou; `unavailable`: sem dado. */
  live: "ok" | "stale" | "unavailable";
  /** Linhas (números distintos) com partida neste ponto. */
  linesTotal: number;
  tripsTotal: number;
  /** Linhas que, a partir DESTE ponto, chegam ao destino (antes de escolher o melhor ponto por linha). */
  linesServing: number;
  tripsServing: number;
  /** Viagens deste ponto cujo caminho ainda não se conhece (não deu para avaliar). */
  tripsUnknown: number;
  /** Alguma opção embarca aqui. */
  usedForBoarding: boolean;
}

export interface AlightStopDto extends StopRefDto {
  sequence: number;
  distanceToDestinationM: number;
}

export interface JourneyVariantDto {
  tripId: number;
  /** Letreiro da viagem (ex.: "CENTRO/FILGUEIRAS"). */
  headsign: string;
  boardingSequence: number;
  alight: AlightStopDto;
  /** Pontos do embarque até a descida (descida − embarque). */
  stopsToAlight: number;
}

interface DepartureBaseDto {
  tripId: number;
  feedId: string;
  /** Hora prevista (real) ou de tabela no ponto de embarque. */
  at: string;
  clock: string;
  /** Cai num dia (local) depois do de `generatedAt`. */
  tomorrow: boolean;
}

export interface TableDepartureDto extends DepartureBaseDto {
  kind: "table";
}

export interface RealDepartureDto extends DepartureBaseDto {
  kind: "real";
  vehicleId: string;
  /** Pontos que faltam até o carro chegar ao embarque; nunca negativo. */
  stopsAway: number;
  /** O próximo ponto do carro já é o de embarque, ou o carro já passou dele (`stopsAway` = 0). */
  atOrPastBoarding: boolean;
  /** Instante do GPS e a idade dele contra `generatedAt` (não a idade que a base mandou). */
  gpsAt: string;
  gpsAgeSeconds: number;
}

export type JourneyDepartureDto = TableDepartureDto | RealDepartureDto;

export interface JourneyOptionDto {
  /** `<linha>:<sentido>:<ponto de embarque>`, estável entre pedidos. */
  id: string;
  routeId: number;
  routeNumber: string;
  routeName: string;
  color: string;
  directionId: number;
  boarding: BoardingStopDto;
  /** A descida mais perto do destino entre as variantes (cada variante tem a sua em `variants`). */
  alight: AlightStopDto;
  variants: JourneyVariantDto[];
  hasRealVehicle: boolean;
  /** A próxima partida (pode ser de amanhã). */
  next: JourneyDepartureDto | null;
  /** A seguinte à próxima. */
  following: JourneyDepartureDto | null;
  /** A última de hoje; `null` se não há mais hoje. */
  lastToday: JourneyDepartureDto | null;
  /** A primeira de amanhã, só quando não há mais nenhuma hoje. */
  firstTomorrow: JourneyDepartureDto | null;
  /** Todas as que restam hoje, em ordem (inclui `next` e `following`). */
  today: JourneyDepartureDto[];
  /** As de amanhã que a base mandou (ela manda só parte de amanhã). */
  tomorrow: JourneyDepartureDto[];
}

export interface JourneyResponse {
  generatedAt: string;
  request: {
    from: LatLngDto | null;
    fromStops: number[] | null;
    to: LatLngDto;
    fromRadiusM: number;
    toRadiusM: number;
  };
  freshness: {
    /** Idade, contra `generatedAt`, das partidas ao vivo mais velhas usadas. `null` se nenhuma. */
    oldestLiveAgeSeconds: number | null;
    /** Algum dado veio de reserva porque a base falhou. */
    anyStale: boolean;
  };
  completeness: {
    complete: boolean;
    /** Viagens vistas nos pontos cujo caminho não se conhece. */
    missingTrips: number;
    /** Pontos candidatos sem partidas ao vivo (a base falhou e não havia reserva). */
    failedStops: number[];
    /** Pontos que este pedido não teve tempo de consultar; o servidor continua buscando (resposta antiga não traz). */
    pendingStops?: number[];
    /** O pedido bateu no limite de viagens novas (ou de tempo) por pedido; as que faltam vêm nos próximos. */
    tripLimitReached: boolean;
  };
  boarding: {
    /** Os pontos em que alguma opção embarca, do mais perto da origem ao mais longe. */
    used: BoardingStopDto[];
    candidates: CandidateStopDto[];
    /** Pontos dentro do raio que o servidor não consultou por não mudarem a resposta (resposta antiga não traz). */
    skippedStops?: number;
  };
  options: JourneyOptionDto[];
}

export interface JourneyErrorResponse {
  error: string;
}
