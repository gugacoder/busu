import { useEffect } from "preact/hooks";
import { createStore, useStore } from "../lib/store.ts";

export interface LatLng {
  lat: number;
  lng: number;
}

/** Distância em linha reta, em metros (haversine). */
export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "650 m", "1,2 km": arredondado, porque o GPS do celular não merece mais que isso. */
export function formatDistance(meters: number): string {
  if (meters < 10) return "menos de 10 m";
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

/*
  A localização do celular. Só é pedida depois de um toque da pessoa num convite (requestLocation).
  Se ela já deu a permissão antes, o app retoma sem perguntar de novo (resumeLocationIfGranted):
  nesse caso o navegador não mostra pedido nenhum.
*/
export type LocationStatus = "idle" | "asking" | "on" | "denied" | "unavailable";

export interface LocationState {
  status: LocationStatus;
  position: LatLng | null;
}

export const locationStore = createStore<LocationState>({ status: "idle", position: null });

let watchId: number | null = null;

function startWatch(): void {
  if (watchId !== null) return;
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    locationStore.set({ status: "unavailable", position: null });
    return;
  }
  watchId = navigator.geolocation.watchPosition(
    (pos) => locationStore.set({ status: "on", position: { lat: pos.coords.latitude, lng: pos.coords.longitude } }),
    (err) => {
      stopLocation();
      locationStore.set({ status: err.code === err.PERMISSION_DENIED ? "denied" : "unavailable", position: null });
    },
    { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
  );
}

/** Chamar SÓ a partir de um toque da pessoa. */
export function requestLocation(): void {
  if (locationStore.get().status === "on") return;
  locationStore.set({ status: "asking", position: null });
  startWatch();
}

/**
 * A posição uma vez só. Chamar SÓ a partir de um toque da pessoa.
 * Rejeita com "denied" (bloqueada) ou "unavailable" (sem sinal, sem GPS, navegador sem suporte).
 */
export function locateOnce(): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject("unavailable");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );
  });
}

/** Para de acompanhar (ao sair da tela). Quem já tinha permitido continua "on" e retoma depois. */
export function stopLocation(): void {
  if (watchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
    navigator.geolocation.clearWatch(watchId);
  }
  watchId = null;
}

/** Retoma sem pedir nada, só quando a permissão já existe. */
export async function resumeLocationIfGranted(): Promise<void> {
  if (locationStore.get().status === "on") {
    startWatch();
    return;
  }
  try {
    const perms = typeof navigator === "undefined" ? undefined : navigator.permissions;
    if (!perms) return;
    const status = await perms.query({ name: "geolocation" });
    if (status.state === "granted") startWatch();
  } catch {
    // navegador sem a API de permissões: fica no convite
  }
}

/** Acompanha a localização enquanto a tela está montada. */
export function useLocation(): LocationState {
  const state = useStore(locationStore);
  useEffect(() => {
    void resumeLocationIfGranted();
    return stopLocation;
  }, []);
  return state;
}
