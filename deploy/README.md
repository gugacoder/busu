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
OPERATOR_EMAIL=...                    # the fixed operator, who approves everyone else; REQUIRED
PUBLIC_URL=...                        # the app's https address, no path (links in e-mails); REQUIRED
# optional
# ACCESS_KEY=...                  # 32+ random characters; without it, a key is generated in accounts/access.key
# MAIL_MAX_NOTICES_PER_DAY=200    # notices and invitations per 24 h (codes are counted separately)
# AUTH_MAX_CODES_PER_HOUR=30      # codes sent per hour, all e-mails together
# AUTH_MAX_CODES_PER_DAY=500      # codes sent per day; lower it if the mailbox is shared or its quota is smaller
# DATA_DIR_MAX_MB=500             # cap for the accounts folder, in MB
# MAIL_API_BASE=https://api.mail.hostinger.com
# SESSION_TTL_DAYS=60             # a session ends after this many days without use...
# SESSION_MAX_DAYS=365            # ...and always this many days after sign-in, even in use
```

- **The app refuses to start** (exit code 1; `docker compose logs busu` has the reason after `recuso subir:`) when:
  - `OPERATOR_EMAIL` is missing or invalid;
  - `PUBLIC_URL` is missing, is not https or has a path;
  - `ACCESS_KEY` has fewer than 32 characters;
  - `AUTH_DEV_LOG_CODES=1` is set (a development switch that writes codes to the log);
  - `AUTH_MAX_CODES_PER_DAY`, `MAIL_MAX_NOTICES_PER_DAY` and the operators' reserve (60) add up to 1,000 or more;
  - `access.json` or `sessions.json` is damaged, or the key is missing its content or is not the one that created the stored records. It never overwrites those files: restore them from a backup.
- `AUTH_ALLOWED_EMAILS` and `AUTH_OPEN_SIGNUP` no longer exist. If one is still set, the log shows a warning; remove it. **On the first start with this version**, up to 200 people with a valid session go to the queue (oldest sessions first) and cannot use the app until an operator approves them. Other existing accounts go through the queue when they sign in. Saved data is kept. Back up `accounts/` before that start. **Do not go back to an older version with `AUTH_OPEN_SIGNUP=1`:** it ignores all of this and lets everyone in.
- Anyone may ask for a code; who gets in is decided only after the right code. The fixed operator signs in and opens Ajustes > Pessoas.

- Without `HOSTINGER_MAIL_API_KEY` or `MAIL_FROM` the app still starts, but asking for a code answers 503 "Login indisponível: envio de e-mail não configurado." The startup log says so. The code is never written to the log in production.
- At most `AUTH_MAX_CODES_PER_HOUR` (30) and `AUTH_MAX_CODES_PER_DAY` (500) codes are sent, all e-mails together. Above that, everyone gets the same 503 "Não conseguimos enviar códigos agora. Tente mais tarde.". The log says `login: teto de 30 códigos por hora atingido...` once per window, and how many requests went unsent when the window turns. Windows are fixed and live in memory: two neighbouring days can add up to 1,000 codes, and a restart resets them. Confirm the mailbox quota before going public.
- If the key does not own the `MAIL_FROM` mailbox, sending fails; the log shows `e-mail de login: falhou para t***@example.com (...)`. The log only ever has the status and the masked recipient.
- The answer to "send me a code" does not depend on who the person is. For the same reason the app does not wait for the mail service: a failed send shows only in the log.
- The session cookie is `__Host-busu_session`: `HttpOnly; SameSite=Lax; Secure; Path=/`, with no `Domain`. Over HTTPS the old name (`busu_session`) is not accepted, so anyone signed in with it must sign in again. With `NODE_ENV=production` (set in the image) `Secure` is always on, whatever the request headers say. A session lasts `SESSION_TTL_DAYS` without use and never more than `SESSION_MAX_DAYS` after sign-in (the cookie's `Max-Age` respects both). State-changing requests must carry an `Origin` equal to the public host, so keep Traefik forwarding the `Host` header unchanged (its default).

## Switch to the final domain

Point `busu.codr.studio` to the VPS, remove `BUSU_HOST` (or set it to `busu.codr.studio`), update `PUBLIC_URL` and run `docker compose up -d`. Only the router rule changes; Traefik issues the new certificate.

## Update

```sh
# copy the new code over, then
cd busu/deploy && docker compose up -d --build
docker image prune -f        # frees the old layers (disk is scarce)
```

## Data

Two folders, two different kinds of data:

- `deploy/data/` (mounted at `/data/cache`, variable `CACHE_DIR`): the disk cache of Mobilibus answers. It is regenerable; deleting it only makes the first requests slower. Back it up only if you want to avoid re-downloading.
- `deploy/accounts/` (mounted at `/data/accounts`, variable `DATA_DIR`): `access.json` (access, queue, invitations, operators, limits and history), `access.key` (its key, unless `ACCESS_KEY` is set), `sessions.json` (hashes of the session tokens, never the tokens) and one `account-<hash>.json` per account (saved journeys, saved places, theme, and the e-mail). **Not regenerable: back it up.** Back up the whole folder with the app stopped, so the files match, and keep the backup private. If you use `ACCESS_KEY`, back it up too, separately. Restore `access.json` together with its key: without the right key, the app refuses to start when there are records that depend on it. Restoring an old `access.json` also brings back old access, so check "Pessoas" afterwards. If `access.key` is empty after an interrupted **first** start and there is no `access.json` yet, delete `access.key` and start again. Deleting `access.json` loses all access data, including refusals and removals. Deleting `sessions.json` signs everyone out; deleting an account file erases what that person saved.

## Delete an account

People ask through the contact shown in the app. There is no delete route. First confirm the request came from the account's own address, for example by replying to it and waiting for the answer; the sender of an e-mail can be forged. The server keeps sessions in memory and would write the old ones back, so **it must be stopped**. Other people stay signed in, but pending sign-in codes are lost and the app is down for a few seconds.

```sh
cd busu/deploy
docker compose stop busu
docker compose run --rm --no-deps busu sh -c 'cd /app/apps/server && exec node src/tools/delete-account.ts "$1"' sh person@example.com
docker compose up -d busu        # run this even if the command above failed
```

The command removes that account's `account-<hash>.json`, its entries in `sessions.json` and leftover temporary files. In `access.json`, it erases the person's access or queue entry, the invitations they sent, their address on the ones they received, any operator invitation and their "no more invitations" choice; in the history and in "invited by", a marker replaces the address. For 1 year, only an HMAC of the e-mail may stay, with the invitation counter and the refusal or removal, if any. It uses the server's key (`ACCESS_KEY` or `access.key`) and prints what it removed (`apagados: 1 arquivo(s) e 2 sessão(ões); dados de acesso: apagados`). If it stops halfway, run it again. Use the exact address the person signs in with: `person@` and `person+tag@` are different accounts. If it finds nothing, it asks you to check the address. If `sessions.json` or `access.json` is damaged, or the key is wrong, it stops before deleting anything. For the fixed operator, change `OPERATOR_EMAIL` first; otherwise the role stays.

- **Backups** still hold the account. Delete it from them too (run the same command with `DATA_DIR` set to a restored copy), or keep a record of the request and repeat the deletion after every restore.
- The app log, Traefik's access log, the mailbox that sends the codes (if it keeps sent mail) and the outside services are not touched; check them separately.
- The person's devices keep a local copy. Ask them to choose "Sair" on every device **before** the deletion. Afterwards, the app still offers to sign in: a new sign-in goes to the queue (or shows the refusal or removal), and, if the person is approved, a device with changes it had not sent yet may upload its copy to it.

## If an operator loses access to their e-mail

- **Promoted operator:** the fixed operator opens Ajustes > Pessoas > Operators and revokes them. "Perde todo o acesso" also ends their sessions. Then promote the new address. If someone else may be using the mailbox, do this right away.
- **Fixed operator:** set `OPERATOR_EMAIL` to the new address in `deploy/.env` and run `docker compose up -d`. The old address loses the role at that start, and so do the seats it had reserved, unless it had been promoted before. If so, revoke it in "Pessoas". The old address's sessions stay open but have no access (unless it was promoted).
- **Codes do not arrive because a limit was reached:** an operator still has 2 codes per hour and 6 per day, at most 1 per hour from the same network. The screen shows the same error as for anyone, but the code arrives: choose "Já tenho um código" in the same browser. If that reserve is also used up, use an open session, wait, or restart the app (a restart clears the code counters).

## Before going public: check the topology

The limits depend on the app seeing each visitor's real IP. If everyone arrives as the Docker gateway, the whole app gets **6 sign-in codes per hour**. Docker often hides the real address for IPv6 only, so test IPv4 and IPv6 separately. The app does not log IPs; use Traefik's access log (`--accesslog=true`; its `ClientHost` is the address Traefik passes on). **That log also records URLs, which carry coordinates and typed addresses.** Test only with `/health` and `/api/auth/me`, turn the log off again and delete what it recorded. If it must stay on, remove the query strings and state its retention in the privacy notice (`apps/web/src/auth/Privacy.tsx`) first. Also check that `ClientHost` is a bare IP: with a port (`IP:port`), every connection would get its own limits.

1. **Real IP.** From a machine outside the VPS, run each command and find the request in the Traefik log. The address must be that machine's public one, not `172.x`, `10.x`, `192.168.x`, `fd..` or the VPS's own. If the host has no AAAA record (`dig AAAA $BUSU_HOST`), skip IPv6 and repeat this check before adding one.

   ```sh
   curl -4 -s https://$BUSU_HOST/health; curl -4 -s https://ifconfig.co
   curl -6 -s https://$BUSU_HOST/health; curl -6 -s https://ifconfig.co
   ```

2. **Forged `X-Forwarded-For`.** With `RATE_LIMIT=120`, send 130 requests in under a minute, each with a different forged address. The last ones must be 429; if all are 401, a client can choose its own IP. Repeat with `-6` if there is an AAAA record. This uses up that IP's limit for one minute and does not send e-mail or call outside services.

   ```sh
   for i in $(seq 1 130); do curl -4 -s -o /dev/null -w '%{http_code}\n' -H "X-Forwarded-For: 198.51.100.$i" https://$BUSU_HOST/api/auth/me; done | sort | uniq -c
   ```

   Right after that, request `/api/auth/me` from a second network: it must be 401, not 429. If it is 429, both networks are sharing one IP. Traefik must not trust client headers: `forwardedHeaders.insecure` off, and `forwardedHeaders.trustedIPs` only for a proxy that really sits in front of it.

3. **No way around Traefik.** `docker compose port busu 8787` and `docker port busu` must show no published port, and from outside `curl -m 5 http://<VPS-IP>:8787/health` must fail (also over IPv6: `curl -6 -m 5 'http://[<VPS-IPv6>]:8787/health'`). Every container on `codr-net` can reach the app directly and forge its IP: `docker network inspect codr-net` must list only containers you trust.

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
- Request bodies are capped before they are read: 4 KB on `/api/auth/*`, 128 KB on `/api/account`, 1 KB on the rest of `/api/*`; above that, 413 in JSON.
- Memory limit 384 MB, Node heap 192 MB; logs rotate at 5 MB x 3 files.
- Every `/api/*` data route needs a session (401 otherwise); people without access get 403. `/health`, sign-in, the "no more invitations" page and the static front stay public. `apps/server/src/access/policy.ts` lists every route. `/api/geocode` forwards typed text to photon.komoot.io, now only for signed-in people.
- Sign-in limits (in memory, reset on restart). A "network" is an IPv4 address or an IPv6 /64; a "mailbox" is the e-mail without `+tag` (for Gmail, also without dots). Codes sent: 6/hour and 20/day per network; 12/hour and 40/day per IPv6 /48; 1/minute, 3 per 15 minutes and 5/day per network + mailbox; 10/day per mailbox; plus the two totals. Refused requests do not use up these quotas. Separately, each network gets 10 requests (refused ones count) and 30 code attempts per 15 minutes. If a shared link brings many people behind one carrier IP (CGNAT) and they get 429, the hourly limit per network is `netPerHour` in `apps/server/src/auth/service.ts`.
- A code lasts 10 minutes and 3 attempts and only works in the browser that asked for it (cookie `__Host-busu_login`). Wrong codes never lock an e-mail. Pending codes live only in memory, so a restart invalidates codes not yet used (sessions survive).
- Known leftovers: about 5 networks can use up the hour and 25 the day, which blocks new sign-ins (open sessions keep working); two networks can use up one mailbox's 10 codes a day. There is no CAPTCHA. Watch the log for the `teto de ...` lines. The same attack from a few more networks can also use up an operator's reserve.
- External sources (Mobilibus and Photon, each): 1 pending call per account and 10 in total; background work uses at most 1. Waiting counts toward the deadline (12 s for journeys, 9 s for addresses). Per account: 60 journey requests/minute (10 at once) and 30 address searches/minute (3 at once). Address searches are erased from memory after 1 hour. Saving account data: 20/minute (3 at once).
- When the accounts folder reaches `DATA_DIR_MAX_MB` (counted in 4 KB disk blocks), saves that would grow it answer 507; reading and shrinking still work, and sessions and actions that take access away are always written. The folder is measured on the first save that grows it, then again every 10 minutes when needed (after 1 minute if a save would be refused), so space freed by hand may take that long to count. The log warns from 80% (`dados: perto do teto`) and on refusals (`dados: gravação recusada`).
