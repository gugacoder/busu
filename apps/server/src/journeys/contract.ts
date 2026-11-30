/**
 * Contrato da resposta de `GET /api/journeys`: "de X para Y, sem baldeação".
 * O front é escrito a partir deste arquivo. Mudança aqui é mudança de contrato.
 *
 * Pedido
 *   GET /api/journeys?from=<lat>,<lng>&to=<lat>,<lng>
 *   opcionais: fromStops=<id,id,...>  (trajeto guardado: os pontos de embarque já escolhidos)
 *              fromRadius=<metros>    (padrão 400; raio de busca de pontos em volta de `from`)
 *              toRadius=<metros>      (padrão 400; até onde um ponto de descida "chega" ao destino)
 *   `to` é obrigatório; `from` ou `fromStops` também (um dos dois, ou os dois).
 *   Com `fromStops`, os candidatos de embarque são exatamente esses pontos, e `from`
 *   (se vier) só serve para medir a distância de cada um até a origem.
 *   Erro de entrada: 400 com `{ "error": "<mensagem em português>" }`.
 *   Ocupado (com `Retry-After`): 429 se a conta pediu demais; 503 se a fonte está sem vaga e não
 *   há nada guardado para mostrar.
 *
 * Convenções
 *   - instantes: ISO 8601 em UTC de verdade (`at`, `generatedAt`, `gpsAt`);
 *   - `clock`: a mesma hora, local de Juiz de Fora, "HH:MM:SS", para mostrar;
 *   - distâncias em metros inteiros, em linha reta;
 *   - posições de ponto (`sequence`) são base 1, na lista de pontos da viagem.
 *
 * Como ler a resposta
 *   - `options`: uma por linha + sentido + ponto de embarque, já ordenadas pelo que passa
 *     antes (`next.at`); as sem partida nenhuma vão ao fim. O servidor não esconde nada:
 *     quem decide o destaque (hora ou pontos) é o app.
 *   - cada opção junta as variantes (viagens, `tripId`) que servem; cada partida diz de
 *     qual variante é (`tripId`), e `variants` diz onde cada uma deixa.
 *   - `kind: "real"` = há um ônibus de verdade nessa viagem (com GPS); `"table"` = só horário.
 *   - `boarding.candidates`: todos os pontos consultados, com quantas linhas passam e
 *     quantas servem (permite "do seu lado passam 71 linhas e nenhuma vai para lá").
 *     Num raio grande (`fromRadius` acima de 400), os pontos a mais de 400 m da origem só são
 *     consultados quando alguma viagem já conhecida sai deles, chega ao destino e não embarca
 *     num ponto mais perto; os outros ficam de fora, contados em `boarding.skippedStops`.
 *   - `completeness.complete: false` = faltou conhecer o caminho de algumas viagens, ou
 *     consultar algum ponto (limite por pedido, tempo do pedido ou falha da base): pode haver
 *     linha que serve e não apareceu. Repetir o pedido continua de onde parou.
 *   - Cada pedido tem um tempo (uns 12 s): o que não coube (viagens novas, pontos) o servidor
 *     continua buscando depois de responder, e o próximo pedido já encontra.
 *   - `freshness`: idade do dado ao vivo mais velho usado e se algum veio de reserva (`stale`).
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
    /**
     * Pontos candidatos que este pedido não teve tempo de consultar (aditivo). O servidor
     * continua buscando; os próximos pedidos os trazem. Não é falha da base.
     */
    pendingStops: number[];
    /** O pedido bateu no limite de viagens novas (ou de tempo) por pedido; as que faltam vêm nos próximos. */
    tripLimitReached: boolean;
  };
  boarding: {
    /** Os pontos em que alguma opção embarca, do mais perto da origem ao mais longe. */
    used: BoardingStopDto[];
    candidates: CandidateStopDto[];
    /** Pontos dentro do raio que não foram consultados por não mudarem a resposta (aditivo; ver acima). */
    skippedStops: number;
  };
  options: JourneyOptionDto[];
}

export interface JourneyErrorResponse {
  error: string;
}
