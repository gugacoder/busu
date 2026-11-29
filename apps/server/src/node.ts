/** Ponto de entrada para Node. O que depende de Node (porta, disco) fica aqui. */

import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createAccountService } from "./account/route.ts";
import { createApp } from "./app.ts";
import { createFileDocStore } from "./auth/file-store.ts";
import { createAuthService, parseAllowedEmails } from "./auth/service.ts";
import { createHostingerMailer } from "./mail/hostinger.ts";
import { createLogMailer, type Mailer } from "./mail/mailer.ts";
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
// Dados que NÃO se regeneram: sessões e o que cada conta guardou (trajetos, lugares, tema).
const dataDir = process.env["DATA_DIR"] || fileURLToPath(new URL("../.data/", import.meta.url));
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

// Login por e-mail com código. Sem chave do serviço de e-mail: fora de produção o código sai no registro
// do servidor; em produção o pedido de código responde "login indisponível" e o resto do app sobe igual.
const production = process.env["NODE_ENV"] === "production";
const mailKey = process.env["HOSTINGER_MAIL_API_KEY"] || "";
const mailFrom = process.env["MAIL_FROM"] || "";
let mailer: Mailer | null = null;
let mailNote: string;
if (mailKey && mailFrom) {
  const baseUrl = process.env["MAIL_API_BASE"];
  mailer = createHostingerMailer({ apiKey: mailKey, from: mailFrom, ...(baseUrl ? { baseUrl } : {}) });
  mailNote = "código de login enviado por e-mail";
} else if (!production) {
  mailer = createLogMailer();
  mailNote = "envio de e-mail não configurado: o código de login sai neste registro (só fora de produção)";
} else {
  mailNote = "LOGIN INDISPONÍVEL: envio de e-mail não configurado (defina HOSTINGER_MAIL_API_KEY e MAIL_FROM)";
}
const sessionDays = Number(process.env["SESSION_TTL_DAYS"] || 60);
const allowedEmails = parseAllowedEmails(process.env["AUTH_ALLOWED_EMAILS"]);
const docs = createFileDocStore(dataDir);
const auth = createAuthService({
  store: docs,
  mailer,
  allowedEmails,
  sessionTtlMs: (Number.isFinite(sessionDays) && sessionDays > 0 ? sessionDays : 60) * 24 * 60 * 60_000,
});

const app = createApp({
  journeys,
  places,
  geocoder,
  auth: { service: auth, trustProxy, remoteAddress: (c) => getConnInfo(c).remote.address },
  accounts: createAccountService(docs),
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
  console.log(
    `login: ${mailNote}; ${allowedEmails.length > 0 ? `${allowedEmails.length} e-mail(s) na lista` : "qualquer e-mail pode entrar"}; contas em ${dataDir}`,
  );
  console.log(hasFront ? `front servido de ${webDist}` : `sem build do front em ${webDist}: só a API (rode npm run build:web)`);
});
