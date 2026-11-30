/** Ponto de entrada para Node. O que depende de Node (porta, disco) fica aqui. */

import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createHash, loadAccessKey } from "./access/key.ts";
import { createAccessService } from "./access/service.ts";
import { createAccountService } from "./account/route.ts";
import { createApp } from "./app.ts";
import { createFileDocStore } from "./auth/file-store.ts";
import { describeLoginConfig, loginConfigFromEnv } from "./auth/config.ts";
import { createAuthService, sessionEmails, SESSIONS_DOC } from "./auth/service.ts";
import { createHostingerMailer } from "./mail/hostinger.ts";
import { createLogMailer, type Mailer } from "./mail/mailer.ts";
import { mountStatic } from "./static.ts";
import { createCachedLoader } from "./cache/cached-loader.ts";
import { createSplitStore } from "./cache/bounded-store.ts";
import { createDiskStore } from "./cache/disk-store.ts";
import { createJourneyService } from "./journeys/service.ts";
import { loadStopIndexFromCache } from "./journeys/stop-index.ts";
import { createPlaceService } from "./places/service.ts";
import { loadTripLinesFromCache } from "./places/trip-lines.ts";
import {
  createMobilibusHttp,
  createMobilibusRawApi,
  createMobilibusSource,
  DEPARTURES_KEY_PREFIX,
} from "./source/mobilibus/index.ts";
import { createPhotonGeocoder, createPhotonHttp } from "./source/photon/index.ts";

// A configuração do login é conferida antes de tudo: em produção, sem OPERATOR_EMAIL, sem PUBLIC_URL ou
// com AUTH_DEV_LOG_CODES=1, o servidor recusa subir.
const login = loginConfigFromEnv(process.env);
if (!login.ok) {
  console.error(`busu server: ${login.error}`);
  process.exit(1);
}
const loginConfig = login.config;
for (const line of loginConfig.warnings) console.warn(`busu server: ${line}`);

const port = Number(process.env["PORT"] ?? 8787);
const hostname = process.env["HOST"] || "127.0.0.1";
const webDist = process.env["WEB_DIST"] || fileURLToPath(new URL("../../web/dist", import.meta.url));
const cacheDir = process.env["CACHE_DIR"] ?? fileURLToPath(new URL("../.cache/", import.meta.url));
// Dados que NÃO se regeneram: sessões e o que cada conta guardou (trajetos, lugares, tema).
const dataDir = process.env["DATA_DIR"] || fileURLToPath(new URL("../.data/", import.meta.url));
const maxNewTrips = Number(process.env["MAX_NEW_TRIPS"] || Number.NaN);

const store = createDiskStore(cacheDir);
// O índice de pontos nasce das viagens já guardadas e cresce a cada viagem nova.
const index = await loadStopIndexFromCache(store);
const source = createMobilibusSource({
  api: createMobilibusRawApi(createMobilibusHttp()),
  cache: createCachedLoader({
    // as partidas de um ponto que o índice não conhece (um ID inventado, por exemplo) não viram arquivo
    store: createSplitStore({
      durable: store,
      isDurable: (key) =>
        !key.startsWith(DEPARTURES_KEY_PREFIX) ||
        index.getStop(Number(key.slice(DEPARTURES_KEY_PREFIX.length))) !== undefined,
    }),
  }),
});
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

// Login por e-mail com código. Sem chave do serviço de e-mail, o código só sai no registro com
// AUTH_DEV_LOG_CODES=1 (desenvolvimento); sem as duas coisas, o pedido de código responde 503 e o resto sobe igual.
const { delivery } = loginConfig;
const mailer: Mailer | null =
  delivery.kind === "hostinger"
    ? createHostingerMailer({ apiKey: delivery.apiKey, from: delivery.from, ...(delivery.baseUrl ? { baseUrl: delivery.baseUrl } : {}) })
    : delivery.kind === "log"
      ? createLogMailer()
      : null;
const maxDataMb = Number(process.env["DATA_DIR_MAX_MB"]);
const docs = createFileDocStore(dataDir, {
  maxBytes: (maxDataMb > 0 ? maxDataMb : 500) * 1024 * 1024,
  // sem gravar as sessões ninguém entraria nem sairia direito: elas contam no total, mas nunca são recusadas
  alwaysWrite: [SESSIONS_DOC],
});

// Quem entra, a fila, os convites e os operators. Um arquivo estragado ou a chave errada não viram "ninguém
// recusado, nenhuma vaga ocupada": o servidor recusa subir, sem mexer em nada.
const access = createAccessService({
  store: docs,
  hash: createHash(
    await loadAccessKey(dataDir, loginConfig.accessKey).catch((error: unknown): never => refuseToStart("a chave do acesso", error)),
  ),
  operatorEmail: loginConfig.operatorEmail,
  publicUrl: loginConfig.publicUrl,
  mailer,
  noticesPerDay: loginConfig.noticesPerDay,
  existingEmails: () => sessionEmails(docs, Date.now(), loginConfig.sessionMaxMs),
});
try {
  await sessionEmails(docs, Date.now()); // lê as sessões já aqui: estragadas, o servidor também não sobe
  await access.init();
} catch (error) {
  refuseToStart("os dados de acesso", error);
}
setInterval(() => void access.tick(), 60_000).unref();

function refuseToStart(what: string, error: unknown): never {
  console.error(`busu server: recuso subir: não consegui ler ${what} em DATA_DIR (${error instanceof Error ? error.message : String(error)})`);
  process.exit(1);
}

const auth = createAuthService({
  store: docs,
  mailer,
  admit: (email) => access.admit(email),
  isOperator: async (email) => ["fixed", "operator"].includes((await access.standing(email)) ?? ""),
  sessionTtlMs: loginConfig.sessionTtlMs,
  sessionMaxMs: loginConfig.sessionMaxMs,
  limits: { codesPerHour: loginConfig.codesPerHour, codesPerDay: loginConfig.codesPerDay },
});

const app = createApp({
  journeys,
  places,
  geocoder,
  auth: {
    service: auth,
    access,
    trustProxy,
    secureCookie: loginConfig.secureCookie,
    remoteAddress: (c) => getConnInfo(c).remote.address,
  },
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
  console.log(`${describeLoginConfig(loginConfig)}; contas em ${dataDir}`);
  console.log(hasFront ? `front servido de ${webDist}` : `sem build do front em ${webDist}: só a API (rode npm run build:web)`);
});
