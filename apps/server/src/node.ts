/** Ponto de entrada para Node. O que depende de Node (porta, disco) fica aqui. */

import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createApp } from "./app.ts";
import { mountStatic } from "./static.ts";
import { createCachedLoader } from "./cache/cached-loader.ts";
import { createDiskStore } from "./cache/disk-store.ts";
import { createJourneyService } from "./journeys/service.ts";
import { loadStopIndexFromCache } from "./journeys/stop-index.ts";
import { createPlaceService } from "./places/service.ts";
import { loadTripLinesFromCache } from "./places/trip-lines.ts";
import { createMobilibusHttp, createMobilibusRawApi, createMobilibusSource } from "./source/mobilibus/index.ts";
import { createPhotonGeocoder, createPhotonHttp } from "./source/photon/index.ts";

const port = Number(process.env["PORT"] ?? 8787);
const hostname = process.env["HOST"] || "127.0.0.1";
const webDist = process.env["WEB_DIST"] || fileURLToPath(new URL("../../web/dist", import.meta.url));
const cacheDir = process.env["CACHE_DIR"] ?? fileURLToPath(new URL("../.cache/", import.meta.url));
const maxNewTrips = Number(process.env["MAX_NEW_TRIPS"] || Number.NaN);

const store = createDiskStore(cacheDir);
const source = createMobilibusSource({
  api: createMobilibusRawApi(createMobilibusHttp()),
  cache: createCachedLoader({ store }),
});
// O índice de pontos nasce das viagens já guardadas e cresce a cada viagem nova.
const index = await loadStopIndexFromCache(store);
// De que linha é cada viagem: vem das tabelas em cache, montado junto do índice.
const places = createPlaceService({ index, lines: await loadTripLinesFromCache(store) });
const journeys = createJourneyService({
  source,
  index,
  ...(Number.isFinite(maxNewTrips) && maxNewTrips >= 0 ? { maxNewTripsPerRequest: maxNewTrips } : {}),
});

// Endereços: o texto digitado vai ao Photon (OpenStreetMap), uma chamada por vez, com cache em memória.
const geocoder = createPhotonGeocoder({ http: createPhotonHttp() });

// Per-IP limit on /api/*. RATE_LIMIT is requests per minute (0 turns it off); TRUST_PROXY=1 believes X-Forwarded-For.
const rateLimitPerMin = Number(process.env["RATE_LIMIT"] ?? 120);
const trustProxy = process.env["TRUST_PROXY"] === "1";
const app = createApp({
  journeys,
  places,
  geocoder,
  rateLimit: {
    limit: Number.isFinite(rateLimitPerMin) ? rateLimitPerMin : 120,
    trustProxy,
    remoteAddress: (c) => getConnInfo(c).remote.address,
  },
});
const hasFront = mountStatic(app, webDist);

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(
    `busu server ouvindo em http://${hostname}:${info.port} (${index.tripCount} viagens e ${index.stopCount} pontos no índice)`,
  );
  console.log(hasFront ? `front servido de ${webDist}` : `sem build do front em ${webDist}: só a API (rode npm run build:web)`);
});
