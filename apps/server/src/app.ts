import { Hono } from "hono";
import { registerAccessRoutes } from "./access/route.ts";
import { type AccountService, registerAccountRoutes } from "./account/route.ts";
import { ACCESS_ACCOUNT_LIMIT, ACCOUNT_WRITE_LIMIT, createAccountLimit, GEOCODE_ACCOUNT_LIMIT, JOURNEYS_ACCOUNT_LIMIT, PEOPLE_ACCOUNT_LIMIT } from "./account-limit.ts";
import { type AuthRouteOptions, registerAuth } from "./auth/route.ts";
import { createApiBodyLimit } from "./body-limit.ts";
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
  /**
   * Login por e-mail com código e acesso por aprovação. Com ele, cada rota `/api/*` segue a tabela de
   * access/policy.ts (fora dela, exige acesso); `/health` e o front seguem públicos. Sem ele (testes das rotas de dados), não há login.
   */
  auth?: AuthRouteOptions;
  /** Dados por conta (`/api/account`); só existe com `auth`. */
  accounts?: AccountService;
}

/** Núcleo do servidor: só APIs web padrão (nada de Node), para poder ir à borda. */
export function createApp(options: AppOptions = {}): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true }));
  if (options.rateLimit) app.use("/api/*", createRateLimit(options.rateLimit));
  // antes da guarda de CSRF e de qualquer rota que leia o corpo
  app.use("/api/*", createApiBodyLimit());
  if (options.auth) {
    registerAuth(app, options.auth);
    for (const path of ["/api/access/*", "/api/invites", "/api/invites/*"]) {
      app.use(path, createAccountLimit(ACCESS_ACCOUNT_LIMIT));
    }
    app.use("/api/people/*", createAccountLimit(PEOPLE_ACCOUNT_LIMIT));
    registerAccessRoutes(app, options.auth.access, options.auth.service);
    if (options.accounts) {
      const limitWrites = createAccountLimit(ACCOUNT_WRITE_LIMIT);
      app.use("/api/account", (c, next) => (c.req.method === "PUT" ? limitWrites(c, next) : next()));
      registerAccountRoutes(app, options.accounts);
    }
  }
  app.use("/api/journeys", createAccountLimit(JOURNEYS_ACCOUNT_LIMIT));
  app.use("/api/geocode", createAccountLimit(GEOCODE_ACCOUNT_LIMIT));
  registerJourneyRoute(app, options.journeys);
  registerPlaceRoutes(app, options.places);
  registerGeocodeRoute(app, options.geocoder);
  return app;
}
