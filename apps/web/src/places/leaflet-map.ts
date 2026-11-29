/*
  O mapa de apontar um lugar: Leaflet sobre os tiles padrão do OpenStreetMap, com um pino que se
  põe com um toque e se arrasta. Este arquivo é o ÚNICO que importa o Leaflet, e só é carregado
  (import dinâmico, em MapPicker.tsx) quando alguém abre o mapa: não pesa a primeira tela.
  Os tiles vêm da rede a cada uso; nada deles entra no cache do app.
*/
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface PinMapOptions {
  center: MapPoint;
  zoom: number;
  /** Onde o pino começa; null = sem pino até o primeiro toque. */
  pin: MapPoint | null;
  /** O raio, em metros, do círculo em volta do pino (onde o app procura os pontos de ônibus). */
  radiusM: number;
  /** Chamado quando a pessoa põe ou move o pino. */
  onPin: (at: MapPoint) => void;
}

export interface PinMap {
  /** Os pontos de ônibus perto do pino, desenhados como bolinhas. */
  setStops(stops: readonly (MapPoint & { name: string })[]): void;
  destroy(): void;
}

export const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = '&copy; colaboradores do <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

export function createPinMap(el: HTMLElement, options: PinMapOptions): PinMap {
  const map = L.map(el, { center: [options.center.lat, options.center.lng], zoom: options.zoom, zoomControl: true });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);

  // o pino é desenhado em CSS (places.css): nada de imagem do Leaflet para o empacotador achar
  const icon = L.divIcon({ className: "mapp-pin", iconSize: [36, 46], iconAnchor: [18, 46], html: "<span></span>" });
  const stopsLayer = L.layerGroup().addTo(map);
  let marker: L.Marker | null = null;
  let circle: L.Circle | null = null;

  const place = (at: L.LatLng) => {
    if (!marker) {
      marker = L.marker(at, { icon, draggable: true, autoPan: true, keyboard: false, zIndexOffset: 1000 }).addTo(map);
      marker.on("drag", () => circle?.setLatLng(marker!.getLatLng()));
      marker.on("dragend", () => report(marker!.getLatLng()));
      circle = L.circle(at, { radius: options.radiusM, className: "mapp-ring", interactive: false }).addTo(map);
    } else {
      marker.setLatLng(at);
      circle?.setLatLng(at);
    }
  };
  const report = (at: L.LatLng) => options.onPin({ lat: at.lat, lng: at.lng });

  if (options.pin) place(L.latLng(options.pin.lat, options.pin.lng));
  map.on("click", (e: L.LeafletMouseEvent) => {
    place(e.latlng);
    report(e.latlng);
  });

  // a gaveta acabou de abrir: o Leaflet só acerta o tamanho depois que a caixa assenta
  const settle = setTimeout(() => map.invalidateSize(), 60);

  return {
    setStops(stops) {
      stopsLayer.clearLayers();
      for (const s of stops) {
        L.circleMarker([s.lat, s.lng], { radius: 7, className: "mapp-stop", interactive: false }).addTo(stopsLayer);
      }
    },
    destroy() {
      clearTimeout(settle);
      map.remove();
    },
  };
}
