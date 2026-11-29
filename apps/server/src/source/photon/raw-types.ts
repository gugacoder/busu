/** O formato CRU do Photon (GeoJSON). Só o adaptador conhece isto. Tudo é opcional: confira antes de usar. */

export interface RawPhotonProperties {
  osm_type?: string;
  osm_id?: number;
  /** A chave e o valor da etiqueta principal do OpenStreetMap ("highway" / "residential", "amenity" / "bus_station"). */
  osm_key?: string;
  osm_value?: string;
  /** "house", "street", "locality", "district", "city", "county", "state", "country", "other". */
  type?: string;
  name?: string;
  street?: string;
  housenumber?: string;
  /** O bairro. */
  district?: string;
  /** Um pedaço do bairro, quando o mapa tem. */
  locality?: string;
  city?: string;
  county?: string;
  state?: string;
  postcode?: string;
  countrycode?: string;
  /** A caixa do objeto: [longitude oeste, latitude norte, longitude leste, latitude sul]. */
  extent?: number[];
}

export interface RawPhotonFeature {
  type?: string;
  properties?: RawPhotonProperties;
  geometry?: { type?: string; coordinates?: number[] };
}

export interface RawPhotonResponse {
  type?: string;
  features?: RawPhotonFeature[];
}
