# Deploy (Docker Compose behind Traefik)

The app is one Node 24 process (API + built front on port 8787). Compose does not publish any port; Traefik reaches it over the external network `codr-net`.

## Build and start (first time, on a nip.io address)

```sh
# on the VPS, with the project copied to the machine
cd busu/deploy
mkdir -p data && sudo chown 1000:1000 data     # the container runs as user "node" (uid 1000)
export BUSU_HOST=busu.<VPS-IP>.nip.io          # e.g. busu.203.0.113.10.nip.io
docker compose up -d --build
docker compose ps                              # "healthy" after ~20 s
curl -s https://$BUSU_HOST/health              # {"ok":true}
```

To keep the variable between sessions, put `BUSU_HOST=...` in `deploy/.env` (Compose reads it).

## Switch to the final domain

Point `busu.codr.studio` to the VPS, remove `BUSU_HOST` (or set it to `busu.codr.studio`) and run `docker compose up -d`. Only the router rule changes; Traefik issues the new certificate.

## Update

```sh
# copy the new code over, then
cd busu/deploy && docker compose up -d --build
docker image prune -f        # frees the old layers (disk is scarce)
```

## Data

The disk cache of Mobilibus answers lives in `deploy/data/` (mounted at `/data/cache`, variable `CACHE_DIR`). It is regenerable; deleting it only makes the first requests slower. Back it up only if you want to avoid re-downloading.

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
- No auth: anyone on the internet can use the app, and `/api/geocode` forwards typed text to photon.komoot.io.
