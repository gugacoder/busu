/**
 * Contrato das três rotas de apoio de lugares. O front é escrito a partir destes tipos.
 * Nenhuma delas chama a base ao vivo: respondem do índice de pontos e das tabelas
 * (`timetable`, `routes`) que já estão em cache.
 *
 * - `GET /api/stops/near?at=<lat>,<lng>&radius=<m>`        -> `StopsNearResponse`
 *     radius: padrão 150, máximo 1000. Do ponto mais perto ao mais longe.
 *     Cada ponto traz `towards` (aditivo): até 3 bairros distintos que vêm logo DEPOIS do
 *     ponto, somando todas as viagens que passam nele; mais linhas indo para lá primeiro e,
 *     em empate, o mais perto no caminho. O bairro do próprio ponto não conta.
 * - `GET /api/destinations?fromStops=<id,id>`              -> `DestinationsResponse`
 *   `GET /api/destinations?from=<lat>,<lng>&fromRadius=<m>`
 *     fromRadius: padrão 400, máximo 2000 (os dois lados da rua ficam a uns 250 m).
 *     order: `lines` (padrão: mais linhas primeiro) ou `path` (a ordem do caminho: menor `order`,
 *     em empate mais linhas; destinos do tipo rua no FIM, na ordem do caminho). Outro valor: 400.
 *     Cada bairro traz `streets`: as ruas dele por onde passam as viagens depois do embarque,
 *     para a pessoa dizer EM QUE PARTE do bairro quer chegar (coordenada própria por rua).
 * - `GET /api/places/search?q=<texto>&limit=<n>`           -> `PlacesSearchResponse`
 *     q: pelo menos 2 letras. limit: padrão 8, máximo 25.
 *
 * Erros: `{ error: string }` em português, com 400 (pedido inválido) ou 503 (sem índice).
 *
 * Convenções:
 * - "bairro" sai de `parseStopName` (neighborhood.ts), a regra em 3 níveis; ponto sem
 *   bairro cai para o nome da rua (`kind: "street"`), e sem rua para o nome do ponto;
 * - posições e contagens de pontos são sobre a lista de pontos da viagem;
 * - viagem sem linha conhecida (sem `timetable` em cache) aparece com `number: null`
 *   e o nome da viagem.
 */

export interface PlacesErrorResponse {
  error: string;
}

/** Uma linha como o passageiro a conhece. */
export interface LineRefDto {
  /** Número (`shortName`); `null` quando a linha da viagem não é conhecida. */
  number: string | null;
  /** Nome da linha, ou o nome da viagem quando não há linha. */
  name: string;
}

// ----------------------------------------------------------- /api/stops/near

/** Para onde uma linha segue a partir do ponto, num sentido. */
export interface LineHeadingDto {
  /** Bairro do último ponto da viagem (ou a rua, ou o nome do ponto, quando não há bairro). */
  destination: string;
  /** Quantos pontos faltam do ponto consultado até o fim da viagem (>= 1). */
  stopsToEnd: number;
}

export interface LineAtStopDto extends LineRefDto {
  /** Destinos distintos das variantes que passam neste ponto, do mais perto ao mais longe. */
  headings: LineHeadingDto[];
}

/** Um bairro logo depois do ponto, para quem pensa no próximo bairro e não no fim da linha. */
export interface TowardsDto {
  name: string;
  /** Quantas linhas distintas passam do ponto para esse bairro. */
  lineCount: number;
}

export interface StopNearDto {
  id: number;
  /** Nome do ponto como a base o dá (endereço). */
  name: string;
  lat: number;
  lng: number;
  /** Metros, arredondados. */
  distanceM: number;
  /** Bairro do ponto (pela regra), ou `null`. */
  neighborhood: string | null;
  /** Até 3 próximos bairros depois do ponto (ver o contrato acima). */
  towards: TowardsDto[];
  /** Linhas que passam no ponto e seguem adiante (viagens que terminam nele ficam de fora). */
  lines: LineAtStopDto[];
}

export interface StopsNearResponse {
  at: { lat: number; lng: number };
  radiusM: number;
  stops: StopNearDto[];
}

// ------------------------------------------------------- /api/destinations

export interface DestinationLineDto extends LineRefDto {
  /** Ordem do bairro no caminho desta linha: 1 = primeiro bairro depois do embarque. */
  order: number;
}

/** De qual ponto de embarque se chega ao bairro, e por quais linhas. */
export interface DestinationBoardingDto {
  stopId: number;
  stopName: string;
  lines: DestinationLineDto[];
}

/** Uma rua de um bairro de destino, depois do ponto de embarque. */
export interface DestinationStreetDto {
  /** Logradouro, na grafia mais frequente (com acento). */
  name: string;
  /** Ponto da rua, dentro do bairro, mais perto do centro dos pontos dela. */
  lat: number;
  lng: number;
  /** Quantos pontos distintos da rua (neste bairro) vêm depois do embarque. */
  stopCount: number;
  /** Linhas que passam na rua depois do embarque. */
  lines: LineRefDto[];
}

export interface DestinationDto {
  /** Chave estável (bairro sem acento e sem caixa; `street:` para o que caiu na rua). */
  id: string;
  /** `neighborhood` = bairro pela regra; `street` = ponto sem bairro, agrupado pela rua. */
  kind: "neighborhood" | "street";
  name: string;
  /** Ponto do bairro (entre os alcançados) mais perto do centro do grupo. */
  lat: number;
  lng: number;
  /** Quantos pontos distintos do bairro vêm depois do embarque. */
  stopCount: number;
  /** Menor ordem em que o bairro aparece no caminho (1 = o primeiro depois do embarque). */
  order: number;
  /** Linhas distintas que chegam ao bairro (união dos embarques). */
  lines: LineRefDto[];
  boardings: DestinationBoardingDto[];
  /**
   * Ruas do bairro, mais linhas primeiro e, em empate, na ordem do caminho. Sem as de nome
   * genérico ou curto demais. Vazio para `kind: "street"`.
   */
  streets: DestinationStreetDto[];
}

export interface DestinationsResponse {
  /** Pontos de origem usados (os pedidos, ou os achados perto da coordenada). */
  origin: { stopIds: number[] };
  /** Por `order=lines` (padrão): mais linhas primeiro, em empate quem aparece antes no caminho. */
  destinations: DestinationDto[];
}

// ----------------------------------------------------- /api/places/search

export type PlaceKind = "neighborhood" | "street" | "line-end";

export interface PlaceResultDto {
  kind: PlaceKind;
  /** Nome para mostrar. */
  name: string;
  /** Por exemplo "bairro · 42 pontos", "rua · Centro", "ponta da linha 640". */
  subtitle: string;
  lat: number;
  lng: number;
}

export interface PlacesSearchResponse {
  query: string;
  results: PlaceResultDto[];
}
