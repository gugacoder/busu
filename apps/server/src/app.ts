import { Hono } from "hono";
import { registerGeocodeRoute } from "./geocode/route.ts";
import { registerJourneyRoute } from "./journeys/route.ts";
import type { JourneyService } from "./journeys/service.ts";
import { registerPlaceRoutes } from "./places/route.ts";
import type { PlaceService } from "./places/service.ts";
import { createRateLimit, type RateLimitOptions } from "./rate-limit.ts";
import type { Geocoder } from "./source/photon/source.ts";

export interface AppOptions {
  /** Cálculo de trajetos; sem ele, `/api/journeys` responde 503. */
  journeys?: JourneyService;
  /** Consultas de lugares (`/api/stops/near`, `/api/destinations`, `/api/places/search`); sem ele, 503. */
  places?: PlaceService;
  /** Endereços pelo OpenStreetMap (`/api/geocode`); sem ele, 503. */
  geocoder?: Geocoder;
  /** Per-IP limit on `/api/*`; without it there is no limit (`/health` and the front are never limited). */
  rateLimit?: RateLimitOptions;
}

/** Núcleo do servidor: só APIs web padrão (nada de Node), para poder ir à borda. */
export function createApp(options: AppOptions = {}): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true }));
  if (options.rateLimit) app.use("/api/*", createRateLimit(options.rateLimit));
  registerJourneyRoute(app, options.journeys);
  registerPlaceRoutes(app, options.places);
  registerGeocodeRoute(app, options.geocoder);
  return app;
}
