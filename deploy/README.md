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
AUTH_ALLOWED_EMAILS=a@example.com,b@example.com   # who may sign in (case-insensitive); empty = anyone
# optional
# MAIL_API_BASE=https://api.mail.hostinger.com
# SESSION_TTL_DAYS=60
```

- Without `HOSTINGER_MAIL_API_KEY` or `MAIL_FROM` the app still starts, but asking for a code answers 503 "Login indisponível: envio de e-mail não configurado." The startup log says so. In production the code is never written to the log.
- If the key does not own the `MAIL_FROM` mailbox, sending fails; the log shows `e-mail de login: falhou para t***@example.com (...)`. The log only ever has the status and the masked recipient.
- The answer to "send me a code" is the same whether or not the e-mail is on the list, so the list cannot be probed. For the same reason the app does not wait for the mail service: a failed send shows only in the log.
- The session cookie is `HttpOnly; SameSite=Lax; Secure` (Secure because Traefik sets `X-Forwarded-Proto: https` and `TRUST_PROXY=1`). State-changing requests must carry an `Origin` equal to the public host, so keep Traefik forwarding the `Host` header unchanged (its default).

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

- Per-IP limit on `/api/*`: `RATE_LIMIT` requests per minute (default 120, 0 disables). `TRUST_PROXY=1` (set in compose) makes the app use the last `X-Forwarded-For` entry, i.e. the client IP Traefik saw. Without it, every visitor would share Traefik's IP. Do not set it if the container is reachable without Traefik.
- Memory limit 384 MB, Node heap 192 MB; logs rotate at 5 MB x 3 files.
- Every `/api/*` data route needs a session (401 otherwise); `/health`, `/api/auth/*` and the static front stay public. `/api/geocode` forwards typed text to photon.komoot.io, now only for signed-in people.
- Sign-in limits (in memory, reset on restart): one code per e-mail per minute, 5 per e-mail and 10 per IP every 15 minutes; a code lasts 10 minutes and 5 attempts; 30 code attempts per IP every 15 minutes. Pending codes live only in memory, so a restart invalidates codes not yet used (sessions survive).
