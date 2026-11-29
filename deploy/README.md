# Deploy (Docker Compose behind Traefik)

The app is one Node 24 process (API + built front on port 8787). Compose does not publish any port; Traefik reaches it over the external network `codr-net`.

## Build and start (first time, on a nip.io address)

```sh
# on the VPS, with the project copied to the machine
cd busu/deploy
mkdir -p data accounts && sudo chown 1000:1000 data accounts   # the container runs as user "node" (uid 1000)
export BUSU_HOST=busu.<VPS-IP>.nip.io          # e.g. busu.203.0.113.10.nip.io
docker compose up -d --build
docker compose ps                              # "healthy" after ~20 s
curl -s https://$BUSU_HOST/health              # {"ok":true}
```

To keep the variable between sessions, put `BUSU_HOST=...` in `deploy/.env` (Compose reads it).

## Sign-in (e-mail code)

The app asks for an e-mail and sends a 6-digit code; there is no password. Put these in `deploy/.env` (never in the repository; `.env` is git-ignored):

```sh
HOSTINGER_MAIL_API_KEY=...            # Hostinger Mail API key
MAIL_FROM=busu@example.com            # a mailbox that key owns; the code is sent from it
AUTH_ALLOWED_EMAILS=a@example.com,b@example.com   # who may sign in (case-insensitive); REQUIRED, see below
# optional
# AUTH_OPEN_SIGNUP=1              # accept an empty AUTH_ALLOWED_EMAILS: any e-mail may sign in
# AUTH_MAX_CODES_PER_HOUR=30      # codes sent per hour, all e-mails together
# MAIL_API_BASE=https://api.mail.hostinger.com
# SESSION_TTL_DAYS=60             # a session ends after this many days without use...
# SESSION_MAX_DAYS=365            # ...and always this many days after sign-in, even in use
```

- **The app refuses to start** (exit code 1, `docker compose logs busu` says `recuso subir: AUTH_ALLOWED_EMAILS está vazia em produção...`) when `AUTH_ALLOWED_EMAILS` is empty, unless `AUTH_OPEN_SIGNUP=1` is set on purpose. An open list lets anyone use the app to send codes to other people's mailboxes. It also refuses `AUTH_DEV_LOG_CODES=1` (a development switch that writes codes to the log).

- Without `HOSTINGER_MAIL_API_KEY` or `MAIL_FROM` the app still starts, but asking for a code answers 503 "Login indisponível: envio de e-mail não configurado." The startup log says so. The code is never written to the log in production.
- At most `AUTH_MAX_CODES_PER_HOUR` codes (default 30) are sent per hour, all e-mails together. Above that, the answer is the same `{"ok":true}` but no e-mail goes out; the log says `login: teto de 30 códigos por hora atingido...` once, and how many requests went unsent when the hour turns.
- If the key does not own the `MAIL_FROM` mailbox, sending fails; the log shows `e-mail de login: falhou para t***@example.com (...)`. The log only ever has the status and the masked recipient.
- The answer to "send me a code" is the same whether or not the e-mail is on the list, so the list cannot be probed. For the same reason the app does not wait for the mail service: a failed send shows only in the log.
- The session cookie is `HttpOnly; SameSite=Lax; Secure`. With `NODE_ENV=production` (set in the image) `Secure` is always on, whatever the request headers say. A session lasts `SESSION_TTL_DAYS` without use and never more than `SESSION_MAX_DAYS` after sign-in (the cookie's `Max-Age` respects both). State-changing requests must carry an `Origin` equal to the public host, so keep Traefik forwarding the `Host` header unchanged (its default).

## Switch to the final domain

Point `busu.codr.studio` to the VPS, remove `BUSU_HOST` (or set it to `busu.codr.studio`) and run `docker compose up -d`. Only the router rule changes; Traefik issues the new certificate.

## Update

```sh
# copy the new code over, then
cd busu/deploy && docker compose up -d --build
docker image prune -f        # frees the old layers (disk is scarce)
```

## Data

Two folders, two different kinds of data:

- `deploy/data/` (mounted at `/data/cache`, variable `CACHE_DIR`): the disk cache of Mobilibus answers. It is regenerable; deleting it only makes the first requests slower. Back it up only if you want to avoid re-downloading.
- `deploy/accounts/` (mounted at `/data/accounts`, variable `DATA_DIR`): `sessions.json` (hashes of the session tokens, never the tokens) and one `account-<hash>.json` per account (saved journeys, saved places, theme, and the e-mail). **Not regenerable: back it up.** Deleting `sessions.json` signs everyone out; deleting an account file erases what that person saved.

## Warm the cache

A new server has an empty stop index (the source cannot search stops by coordinate). Inside the container:

```sh
docker compose exec busu sh -c "cd /app/apps/server && node src/tools/warmup.ts --seed-fixtures --dry-run"   # shows the plan, no calls
docker compose exec busu sh -c "cd /app/apps/server && node src/tools/warmup.ts --seed-fixtures"            # seeds from bundled fixtures, then fetches the rest
```

It makes one call at a time (1.2 s pause) and is resumable. Restart afterwards so the server rebuilds its index from the cache: `docker compose restart busu`. Options are described in the project README ("Aquecer o cache").

## Does Mobilibus accept this machine's IP?

Run on the VPS (outside Docker is fine); 200 means yes (checked from the dev machine); 403/429 or a challenge page means the IP is blocked or limited:

```sh
curl -s -o /dev/null -w "%{http_code}\n" "https://mobilibus.com/api/routes?project_id=916"
```

For a real data call, use the app itself after startup: `curl -s "https://$BUSU_HOST/api/places/search?q=centro"` and read `docker compose logs busu`.

## Notes

- Per-IP limit on `/api/*`: `RATE_LIMIT` requests per minute (default 120, 0 disables). `TRUST_PROXY=1` (set in compose) makes the app use the last `X-Forwarded-For` entry, i.e. the client IP Traefik saw. Without it, every visitor would share Traefik's IP.
- This assumes Traefik is the edge: the only hop between the internet and the container. Only set `TRUST_PROXY=1` behind a proxy that rewrites `X-Forwarded-For` (Traefik at the edge puts the peer it saw as the last entry; the app reads only that one, so entries a client invents are ignored). If the container is reachable without that proxy, anyone can pick their own IP for the limits.
- Request bodies are capped before they are read: 4 KB on `/api/auth/*`, 512 KB on `/api/account`, 1 KB on the rest of `/api/*`; above that, 413 in JSON.
- Memory limit 384 MB, Node heap 192 MB; logs rotate at 5 MB x 3 files.
- Every `/api/*` data route needs a session (401 otherwise); `/health`, `/api/auth/*` and the static front stay public. `/api/geocode` forwards typed text to photon.komoot.io, now only for signed-in people.
- Sign-in limits (in memory, reset on restart): one code per e-mail per minute, 5 per e-mail and 10 per IP every 15 minutes, and `AUTH_MAX_CODES_PER_HOUR` in total; a code lasts 10 minutes and 5 attempts; 30 code attempts per IP every 15 minutes. Wrong codes also count per e-mail, across new codes: 5 in 15 minutes lock that e-mail for 15 minutes, each further lock doubles (up to 4 hours), and a successful sign-in clears it. The lock looks the same for e-mails on and off the list. Pending codes live only in memory, so a restart invalidates codes not yet used (sessions survive).
