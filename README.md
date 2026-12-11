# YellowGSC — панель Search Console + Bing по всему портфелю

Одна страница со всеми сайтами из Google Search Console и Bing Webmaster: клики / показы / CTR / позиция
за 7 / 28 / 90 дней, дельты к предыдущему периоду той же длины, спарклайны. Клик по строке — график,
striking distance (позиции 4–20) и топ запросов. Дизайн — токены YellowTDS: navy-фон, матричный дождь,
стеклянные панели с зелёным свечением, Inter + JetBrains Mono.

Работает на бесплатном тарифе Cloudflare: Worker + D1 + Cron + Access (email-OTP) на `gsc.mirvo.cc`.

## Как устроено

```mermaid
flowchart LR
  C[Cron · каждые 6 ч] --> W[Worker · collect]
  R[Кнопка Refresh] --> W
  W -->|service account JWT| G[Search Console API]
  W -->|API key| B[Bing Webmaster API]
  W -->|upsert json_each| D[(D1 · daily / properties / runs)]
  U[Браузер · gsc.mirvo.cc] -->|только чтение D1| W
  U -->|клик по сайту · запросы| G
```

- `src/index.ts` — роутер: `/` (таблица), `/site/<host>` (фрагмент детализации, живой запрос запросов), `/refresh`.
- `src/collect.ts` — сбор: GSC под service account (RS256-JWT на Web Crypto), Bing под ключом; ошибки по сайтам не ретраятся бесконечно, а пишутся в `runs` и показываются в шапке.
- `src/report.ts` — чистая логика периодов: окно каждого источника заканчивается на его последней дате (у GSC и Bing разный лаг), `position_sum` → средневзвешенная позиция.
- `src/render.ts`, `src/style.ts` — HTML/CSS без фреймворка.
- Внешние API не дёргаются при загрузке страницы — Bing троттлит, GSC платный по квоте.

## Деплой

```bash
npm i
npx wrangler login
npx wrangler d1 create gsc-panel            # id → wrangler.toml
npx wrangler d1 execute gsc-panel --remote --file=schema.sql
npx wrangler secret put GSC_SA_JSON         # JSON-ключ service account (Restricted в GSC)
npx wrangler secret put BING_API_KEY        # ключ Bing Webmaster API
npx wrangler deploy                         # заодно создаёт custom domain gsc.mirvo.cc
```

Затем Cloudflare Zero Trust → Access → Applications → Self-hosted → `gsc.mirvo.cc` → политика «Emails» с One-time PIN.

## Разработка

```bash
npm test          # vitest: логика периодов, сбор на фейковой D1 (node:sqlite), роуты воркера
npm run check     # tsc для src и test
npm run preview   # HTML на синтетических данных → /tmp/gsc-panel-preview
npm run dev       # wrangler dev + локальная D1 (db:init выполняется один раз)
```
