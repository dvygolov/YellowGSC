# YellowGSC

One page for the whole site portfolio: **Google Search Console + Bing Webmaster**. Clicks, impressions, CTR and average position over 7 / 28 / 90 days, deltas against the previous period of the same length, sparklines. Click a row — daily chart, striking distance (positions 4–20) and top queries.

The UI is in English. The logo is the YellowTDS mask with a gold monocle on the right eye (its own icon, `public/logo.png`).

Free Cloudflare: **Worker + D1 + Cron + built-in sign-in**. No server, no framework, no OAuth: GSC is read with service accounts (RS256-JWT via Web Crypto), Bing with API keys.

**[Русская версия → README.md](README.md)**

> The panel runs at `gsc.mirvo.cc` (Cloudflare account NRD Lazy 1). Sign-in key lives in KeePass `RefchatSDT/NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)`; the session cookie lasts 30 days.

## Architecture

```mermaid
flowchart LR
  C[Cron · every 6 h] --> W[Worker · collect]
  R[Refresh · POST] --> W
  W -->|service account JWT| G[Search Console API]
  W -->|API key| B[Bing Webmaster API]
  W -->|upsert| D[(D1 · daily / properties / runs)]
  U[Browser] --> L[/login · key + HMAC cookie/]
  L --> U
  U -->|reads D1 only| W
  U -->|row click · queries| G
```

- `src/index.ts` — auth gate + router: `/` (table), `/site/<host>` (detail fragment, live queries), `/refresh` (POST), `/login`, `/logout`.
- `src/auth.ts` — single-key sign-in: the same secret (`AUTH_SECRET`) is typed into the form and signs the `<exp>.<HMAC-SHA256>` cookie. With no secret the whole panel is closed (503 with a hint). 10 attempts/minute per IP via a rate limiter, SHA-256 comparison, `HttpOnly; Secure; SameSite=Lax`, `next` restricted to internal paths.
- `src/collect.ts` — collection: GSC under each service account, Bing under each key; `properties.gsc_sa` / `bing_key` remember which key sees a site (live queries use the same key). `sc-domain:` beats URL-prefix; unverified properties are filtered out.
- `src/report.ts` — pure period logic: each source's window ends at its own latest date (GSC and Bing lag differently), `position_sum` → impression-weighted average position.
- `src/render.ts`, `src/style.ts` — HTML/CSS with no framework. YellowTDS design tokens: navy background, matrix rain, glass panels with green glow, Inter + JetBrains Mono.
- External APIs are not called when the table loads: only cron/Refresh and the per-site click. No proxy — a service account is a separate identity without cookies or a fingerprint, and Workers `fetch` cannot be proxied; if Google starts blocking by IP it shows in the header (`GSC 12/13` + errors).

## Deploy from scratch

```bash
npm ci
npx wrangler login
npx wrangler d1 create yellowgsc                       # id → database_id in wrangler.toml
npm run db:init
npx wrangler secret put AUTH_SECRET                    # long random string — sign-in key and cookie signature
npx wrangler secret put GSC_SA_JSON                    # service account JSON key (Restricted in GSC) or a JSON array of keys
npx wrangler secret put BING_API_KEY                   # Bing Webmaster API key, several separated by comma/space
npm run deploy                                         # creates the custom domain from wrangler.toml
```

Cloudflare notes:

- Cron requires the account's workers.dev subdomain (once: `PUT /accounts/<id>/workers/subdomain`, or open Workers & Pages in the dashboard). The worker itself is not published there (`workers_dev = false`).
- The rate limiter is declared via `[[unsafe.bindings]]` — that is wrangler's syntax; the "experimental" warning is expected.
- Cloudflare Access is **not used**: enabling Zero Trust, even on Free, requires a checkout with a payment profile in this account. Hence sign-in inside the worker.
- `database_id` in `wrangler.toml` is a placeholder; a local `wrangler.local.toml` (not in git) supplies the real one: `npm run deploy:local`, `npm run db:init:local`.

### Updates and operations

```bash
source tools/cf-env.sh          # Cloudflare token from KeePass into env, values never printed
npm run deploy:local            # also restores the cron schedule
npx wrangler secret list
```

First collection — the **Refresh** button (6–8 s for 14 sites). Then automatically every 6 hours. Changing `AUTH_SECRET` kills all sessions. Sites with no data in the period show "—" and a `g`/`b` badge.

## Development

```bash
npm test           # vitest: periods, collection against a fake D1 (node:sqlite), routes, sign-in (35 tests)
npm run check      # tsc for src and test
npm run preview    # HTML on synthetic data → /tmp/gsc-panel-preview (including login.html)
npm run dev        # wrangler dev + local D1 (db:init once)
```

`tools/` — machine helpers: `cf-env.sh` (Cloudflare token for wrangler from KeePass), `kpx.sh` (KeePass field without `\r\n`), `yf.sh` + `cf.py` + `yf.py` (YellowFox profile tabs for Cloudflare/Bing web UIs; endpoint and python in `.local/yf.env`, not in git).

## Limits and scale

Free tier: 100k requests/day, D1 500 MB, 50 subrequests per invocation, 5 crons, 10 ms CPU. Up to ~20 sites as-is; ~100 needs sharded collection (50 subrequests); ~500 means Workers Paid $5/mo plus aggregates. A 190-day sliding window, rewritten without duplicates.

## Status as of 2026-12-11

14 sites: 13 GSC (5 GB + 8 IT) plus `rabonacasinorecensioni.com` (the Lazy 2 service account has access, no GSC data yet). First collection: **GSC 14/14, Bing 12/12, 6.4 s**. Bing returns zeros — confirmed in Bing Webmaster itself ("No pages found", Search Performance 0/0): that's the data, not a panel error.
