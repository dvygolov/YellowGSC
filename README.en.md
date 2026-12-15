# YellowGSC

One page for the whole site portfolio: **Google Search Console + Bing Webmaster**. Clicks, impressions, CTR and average position over 7 / 28 / 90 days, deltas against the previous period of the same length, sparklines. Click a row — daily chart, striking distance (positions 4–20) and top queries.

The UI is in English. The logo is the YellowTDS mask with a gold monocle on the right eye (its own icon, `public/logo.png`).

No framework, no OAuth: GSC is read with service accounts (RS256-JWT via Web Crypto), Bing with API keys. The handler code is the same for both ways of running it — the server (production) and the Cloudflare Worker (archive).

**[Русская версия → README.md](README.md)**

> Since 2026-12-15 the panel runs on the Yellow TDS server (`94.131.49.183`, next to Yellow TDS and brands-panel): Node 26 + `node:sqlite`, systemd + nginx. Cloudflare stays as the DNS proxy and TLS front. Sign-in key lives in KeePass `RefchatSDT/NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)`; the session cookie lasts 30 days.

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| CF[Cloudflare · proxied DNS]
  CF --> N[nginx · Let's Encrypt]
  N --> W[Node · server/http.mjs → src/index.ts]
  L[/login · key + HMAC cookie/] --- W
  T[systemd timer · 00/06/12/18 UTC] --> C[server/collect.mjs → collect]
  R[Refresh · POST] --> C
  C -->|service account JWT| G[Search Console API]
  C -->|API key| B[Bing Webmaster API]
  C -->|upsert| D[(SQLite · daily / properties / runs)]
  W -->|reads only| D
  W -->|row click · queries| G
```

`src/` — the logic, independent of where it runs (TypeScript with `.ts` import specifiers — Node runs it natively, no build step):

- `src/index.ts` — auth gate + router: `/` (table), `/site/<host>` (detail fragment, live queries), `/refresh` (POST), `/login`, `/logout`.
- `src/auth.ts` — single-key sign-in: the same secret (`AUTH_SECRET`) is typed into the form and signs the `<exp>.<HMAC-SHA256>` cookie. With no secret the whole panel is closed (503 with a hint). 10 attempts/minute per IP via a rate limiter, SHA-256 comparison, `HttpOnly; Secure; SameSite=Lax`, `next` restricted to internal paths.
- `src/collect.ts` — collection: GSC under each service account, Bing under each key; `properties.gsc_sa` / `bing_key` remember which key sees a site (live queries use the same key). `sc-domain:` beats URL-prefix; unverified properties are filtered out.
- `src/report.ts` — pure period logic: each source's window ends at its own latest date (GSC and Bing lag differently), `position_sum` → impression-weighted average position.
- `src/render.ts`, `src/style.ts` — HTML/CSS with no framework. YellowTDS design tokens: navy background, matrix rain, glass panels with green glow, Inter + JetBrains Mono.

`server/` — a thin layer for plain Node: it substitutes the Workers bindings without touching `src/`:

- `http.mjs` — panel entry point (`node server/http.mjs`), `collect.mjs` — one collection run for the timer, `import-d1.mjs` — one-off data migration from D1.
- `adapter.js` — `node:http` → `Request` → `worker.fetch()` → `Response` → `ServerResponse`. Listens on `127.0.0.1` only, reached by a single nginx, so it trusts that nginx's `Host` and `X-Forwarded-Proto`. POST bodies up to 64 KB.
- `d1.js` — the D1 API (`prepare / bind / first / all / run / batch`) over `node:sqlite`: the same SQL, including `json_each` and `ON CONFLICT`; `batch` is one transaction.
- `bindings.js` — `makeLimiter` (replaces `ratelimit`) and `makeAssets` (replaces `[assets]`: static files from `public/`).
- `config.js` — reads `/etc/yellowgsc.env` (`YELLOWGSC_ENV_FILE`; process variables win) and builds the `Env` object with the Worker binding names.

External APIs are not called when the table loads: only the timer/Refresh and the per-site click. A service account is a separate identity without cookies or a fingerprint; if Google starts blocking by IP it shows in the header (`GSC 12/13` + errors).

## Server (production)

| What | Where |
|---|---|
| Panel | `https://gsc.mirvo.cc` — Cloudflare (proxied, SSL **Full (strict)**) → nginx → `127.0.0.1:8789` |
| Host | `root@94.131.49.183 -p 3333`, key `~/.ssh/keys/yellowtds_fh_ed25519`, Ubuntu 24.04, Node 26.15 (`/usr/local/bin/node`), no Docker |
| Code | `/var/www/gsc.mirvo.cc` — `root:root`, files 644; only `data/` is writable |
| User | `yellowgsc` (system, no shell), owns `data/` and `/etc/yellowgsc.env` |
| Database | `/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite` (WAL), schema — `schema.sql` |
| Secrets | `/etc/yellowgsc.env` — `0600 yellowgsc`; read by the process itself, not by systemd |
| Services | `yellowgsc.service` (panel, `Restart=always`), `yellowgsc-collect.timer` → `yellowgsc-collect.service` (collection, `flock` against overlap) |
| nginx | `/etc/nginx/sites-available/gsc.mirvo.cc` = `deploy/nginx-gsc.conf` |
| Certificate | Let's Encrypt `gsc.mirvo.cc`, DNS-01 via Cloudflare (hooks `/usr/local/bin/cf-acme-auth.sh`, renewed by the certbot timer) |

Units and the vhost live in `deploy/`; on the server they are installed as copies in `/etc/systemd/system/` and `/etc/nginx/sites-available/`.

`/etc/yellowgsc.env`:

```ini
YELLOWGSC_DB=/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite
AUTH_SECRET=<sign-in key — KeePass «NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)»>
GSC_SA_JSON=[{...service account Lazy 1...},{...service account Lazy 2...}]
BING_API_KEY=<Bing key Lazy 1>,<Bing key Lazy 2>
HOST=127.0.0.1
PORT=8789
```

Values are taken verbatim: surrounding quotes are stripped, escape sequences are not interpreted — so `\n` inside `private_key` stays `\n` until `JSON.parse`. One variable per line.

Differences from the Workers variant:

- Rate limit: `src/auth.ts` takes the IP from `CF-Connecting-IP` — behind Cloudflare it is the real one, every visitor has their own counter. Locally without Cloudflare everyone shares the `local` bucket.
- "Own origin" for POSTs — `https://gsc.mirvo.cc` from nginx's `Host` + `X-Forwarded-Proto`.
- Collection runs in the background of the panel process (Refresh) or as a separate timer process; concurrent SQLite access — WAL + `busy_timeout`.

### Updating the code

```bash
cd YellowGSC && npm test && npm run check
tar czf /tmp/yellowgsc.tgz --owner=0 --group=0 src public schema.sql server deploy package.json README.md README.en.md
scp -P 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 /tmp/yellowgsc.tgz root@94.131.49.183:/tmp/
ssh -p 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 root@94.131.49.183 '
  set -e; cd /var/www/gsc.mirvo.cc
  tar xzf /tmp/yellowgsc.tgz && rm /tmp/yellowgsc.tgz
  find . -path ./data -prune -o -type d -exec chmod 755 {} +   # владелец уже root:root из tar; data/ не трогаем
  find . -path ./data -prune -o -type f -exec chmod 644 {} +
  # if units or the vhost changed: install -m 644 deploy/*.service deploy/*.timer /etc/systemd/system/; systemctl daemon-reload
  systemctl restart yellowgsc && systemctl is-active yellowgsc'
```

The schema rarely changes; `schema.sql` is idempotent (`CREATE TABLE IF NOT EXISTS`) and applied on every database open.

### Operations

```bash
systemctl status yellowgsc                     # panel
journalctl -u yellowgsc -f                     # its log
systemctl start yellowgsc-collect.service      # ad-hoc collection; journalctl -u yellowgsc-collect
systemctl list-timers yellowgsc-collect.timer  # next run
```

Backup without stopping the service:

```bash
node -e "const {DatabaseSync}=require('node:sqlite'); new DatabaseSync('/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite').exec(\"VACUUM INTO '/var/www/gsc.mirvo.cc/data/backup-$(date +%F).sqlite'\")"
```

Footprint: database ~45 KB for 190 days of history, panel process ~37 MB RSS, collection is a 3–6 s burst. Port 8789 (8788 is taken by brands-panel).

### Migrating the data from Cloudflare D1

Export and import (the data is panel aggregates only, no secrets):

```bash
source tools/cf-env.sh
npx wrangler d1 export yellowgsc --remote -c wrangler.local.toml --output=/tmp/yellowgsc-d1.sql
scp -P 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 /tmp/yellowgsc-d1.sql root@94.131.49.183:/tmp/
ssh -p 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 root@94.131.49.183 \
  'cd /var/www/gsc.mirvo.cc && chmod 644 /tmp/yellowgsc-d1.sql && sudo -u yellowgsc node server/import-d1.mjs /tmp/yellowgsc-d1.sql && rm /tmp/yellowgsc-d1.sql'
```

`import-d1.mjs` executes the dump into a temporary database and copies rows into the real one by column names with `INSERT OR REPLACE` on the keys — safe to rerun. Migrated on 2026-12-15: `daily` 351, `properties` 14, `runs` 21.

## Cloudflare Worker variant (archive)

Since 2026-12-15 the `yellowgsc` worker serves no traffic and has no cron: the custom domain `gsc.mirvo.cc` is detached and the schedule is cleared. The script, the `yellowgsc` D1 database and the secrets remain in the NRD Lazy 1 account as an archive. `wrangler.toml` declares neither routes nor cron now — a deploy from it switches nothing back.

To bring the Worker variant back: restore `[[routes]]` with `custom_domain = true` and `[triggers]` in `wrangler.toml`, delete the `gsc` A record (Cloudflare does not allow it alongside a custom domain), `npm run deploy:local`.

```bash
npm ci
npx wrangler login                                   # or source tools/cf-env.sh (token from KeePass)
npx wrangler d1 create yellowgsc                     # id → database_id in wrangler.toml
npm run db:init
npx wrangler secret put AUTH_SECRET                  # long random string — sign-in key and cookie signature
npx wrangler secret put GSC_SA_JSON                  # service account JSON key (Restricted in GSC) or a JSON array of keys
npx wrangler secret put BING_API_KEY                 # Bing Webmaster API key, several separated by comma/space
npm run deploy                                       # creates the custom domain from wrangler.toml
```

Cloudflare notes:

- Cron requires the account's workers.dev subdomain (once: `PUT /accounts/<id>/workers/subdomain`, or open Workers & Pages in the dashboard). The worker itself is not published there (`workers_dev = false`).
- The rate limiter is declared via `[[unsafe.bindings]]` — that is wrangler's syntax; the "experimental" warning is expected.
- Cloudflare Access is **not used**: enabling Zero Trust, even on Free, requires a checkout with a payment profile in this account. Hence sign-in inside the application.
- `database_id` in `wrangler.toml` is a placeholder; a local `wrangler.local.toml` (not in git) supplies the real one: `npm run deploy:local`, `npm run db:init:local`.

## Development

```bash
npm test           # vitest (50 tests): periods, collection against a fake D1, routes, sign-in + server/: D1 wrapper under the real collect, limiter, assets, HTTP adapter
npm run check      # tsc for src and test (server/*.js via JSDoc)
npm run preview    # HTML on synthetic data → /tmp/gsc-panel-preview (including login.html)
npm start          # server variant locally: node server/http.mjs
npm run collect    # one collection run locally: node server/collect.mjs
npm run dev        # wrangler dev + local D1 (db:init once) — archive variant
```

Running the server variant locally — like on the server, with a temporary env file:

```bash
cat > /tmp/yellowgsc-dev.env <<'EOF'
AUTH_SECRET=dev
YELLOWGSC_DB=/tmp/yellowgsc-dev.sqlite
PORT=8789
EOF
YELLOWGSC_ENV_FILE=/tmp/yellowgsc-dev.env npm start
#curl -H 'Host: gsc.mirvo.cc' -H 'X-Forwarded-Proto: https' http://127.0.0.1:8789/login
```

Without `GSC_SA_JSON` / `BING_API_KEY` the collection writes a `runs` row with the source errors and exits with code 1 — handy for checking the panel without external APIs.

`tools/` — machine helpers: `cf-env.sh` (Cloudflare token for wrangler from KeePass), `kpx.sh` (KeePass field without `\r\n`), `yf.sh` + `cf.py` + `yf.py` (YellowFox profile tabs for Cloudflare/Bing web UIs; endpoint and python in `.local/yf.env`, not in git).

## Limits and scale

Server: 2 vCPU / 2 GB shared with Yellow TDS and brands-panel; collecting 14+12 sites takes 3–6 s four times a day, the panel is a read of one SQLite table. A 190-day sliding window, rewritten without duplicates. Up to several hundred sites the limit is the GSC/Bing API quota per service account, not the server.

Free-tier Worker limits (100k requests/day, D1 500 MB, 50 subrequests per invocation, 5 crons, 10 ms CPU) — in the archived README in the commit history.

## Status as of 2026-12-15

14 sites: 13 GSC (5 GB + 8 IT) plus `rabonacasinorecensioni.com` (the Lazy 2 service account has access, no GSC data yet); Bing — 12. Migration from the Worker to the Yellow TDS server: D1 data imported, first collection on the server — **GSC 14/14, Bing 12/12, 3.6 s** (6.2 s on the Worker), timer at 00/06/12/18 UTC. Bing returns zeros — confirmed in Bing Webmaster itself ("No pages found", Search Performance 0/0): that's the data, not a panel error.
