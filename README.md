# YellowGSC

Одна страница со всеми сайтами портфеля: **Google Search Console + Bing Webmaster**. Клики, показы, CTR и позиция за 7 / 28 / 90 дней, дельты к предыдущему периоду той же длины, спарклайны. Клик по строке — график, striking distance (позиции 4–20) и топ запросов.

Интерфейс панели — на английском. Логотип — маска YellowTDS с золотым моноклем на правом глазу (собственная иконка, `public/logo.png`).

Бесплатный Cloudflare: **Worker + D1 + Cron + собственный вход**. Без сервера, без фреймворка, без OAuth: GSC читается service account'ами (RS256-JWT на Web Crypto), Bing — API-ключами.

**[English version → README.en.md](README.en.md)**

> Панель живёт на `gsc.mirvo.cc` (аккаунт Cloudflare NRD Lazy 1). Вход — ключ из KeePass `RefchatSDT/NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)`; cookie на 30 дней.

## Как устроено

```mermaid
flowchart LR
  C[Cron · каждые 6 ч] --> W[Worker · collect]
  R[Refresh · POST] --> W
  W -->|service account JWT| G[Search Console API]
  W -->|API key| B[Bing Webmaster API]
  W -->|upsert| D[(D1 · daily / properties / runs)]
  U[Браузер] --> L[/login · ключ + HMAC-cookie/]
  L --> U
  U -->|только чтение D1| W
  U -->|клик по сайту · запросы| G
```

- `src/index.ts` — гейт авторизации + роутер: `/` (таблица), `/site/<host>` (фрагмент детализации, живой запрос запросов), `/refresh` (POST), `/login`, `/logout`.
- `src/auth.ts` — вход одним ключом: тот же секрет (`AUTH_SECRET`) вводится в форму и подписывает cookie `<exp>.<HMAC-SHA256>`. Без секрета панель закрыта целиком (503 с подсказкой). 10 попыток/минуту с IP через rate limiter, сравнение по SHA-256, `HttpOnly; Secure; SameSite=Lax`, `next` — только внутренний путь.
- `src/collect.ts` — сбор: GSC под каждым service account, Bing под каждым ключом; `properties.gsc_sa` / `bing_key` запоминают, какой ключ видит сайт (live-запросы идут тем же ключом). `sc-domain:` выигрывает у URL-prefix, unverified-свойства отсеиваются.
- `src/report.ts` — чистая логика периодов: окно каждого источника заканчивается на его последней дате (у GSC и Bing разный лаг), `position_sum` → средневзвешенная позиция.
- `src/render.ts`, `src/style.ts` — HTML/CSS без фреймворка. Дизайн — токены YellowTDS: navy-фон, матричный дождь «01», стеклянные панели с зелёным свечением, Inter + JetBrains Mono.
- Внешние API не дёргаются при загрузке таблицы: только cron/Refresh и клик по сайту. Без прокси — service account отдельная идентичность без cookies и отпечатка, а `fetch` в Workers проксировать нельзя; если Google начнёт резать по IP, это видно в шапке (`GSC 12/13` + ошибки).

## Деплой с нуля

```bash
npm ci
npx wrangler login
npx wrangler d1 create yellowgsc                       # id → database_id в wrangler.toml
npm run db:init
npx wrangler secret put AUTH_SECRET                    # длинная случайная строка — ключ входа и подпись cookie
npx wrangler secret put GSC_SA_JSON                    # JSON-ключ service account (Restricted в GSC) или JSON-массив ключей
npx wrangler secret put BING_API_KEY                   # ключ Bing Webmaster API, несколько — через запятую/пробел
npm run deploy                                         # создаст custom domain из wrangler.toml
```

Нюансы Cloudflare:

- Cron требует workers.dev-сабдомен аккаунта (один раз: `PUT /accounts/<id>/workers/subdomain` или открыть Workers & Pages в дашборде). Сам воркер на нём не публикуется (`workers_dev = false`).
- Rate limiter объявлен через `[[unsafe.bindings]]` — такой синтаксис у wrangler; warning про «experimental» нормален.
- Cloudflare Access **не используется**: включение Zero Trust даже на Free в этом аккаунте требует checkout с платёжным профилем. Поэтому вход внутри воркера.
- `database_id` в `wrangler.toml` — плейсхолдер; локальный `wrangler.local.toml` (не в git) подставляет реальный: `npm run deploy:local`, `npm run db:init:local`.

### Обновление и эксплуатация

```bash
source tools/cf-env.sh          # токен Cloudflare из KeePass в env, значения не печатаются
npm run deploy:local            # заодно восстанавливает cron
npx wrangler secret list
```

Первый сбор — кнопка **Refresh** (6–8 с на 14 сайтов). Дальше сам каждые 6 часов. Смена `AUTH_SECRET` валит все сессии. Сайты без данных за период показываются с «—» и бейджем `g`/`b`.

## Разработка

```bash
npm test           # vitest: периоды, сбор на фейковой D1 (node:sqlite), роуты, вход (35 тестов)
npm run check      # tsc для src и test
npm run preview    # HTML на синтетических данных → /tmp/gsc-panel-preview (включая login.html)
npm run dev        # wrangler dev + локальная D1 (db:init один раз)
```

`tools/` — машинные помощники: `cf-env.sh` (токен для wrangler из KeePass), `kpx.sh` (поле из KeePass без `\r\n`), `yf.sh` + `cf.py` + `yf.py` (вкладки YellowFox-профиля для веб-кабинетов Cloudflare/Bing; эндпоинт и python в `.local/yf.env`, не в git).

## Лимиты и масштаб

Free: 100k запросов/день, D1 500 МБ, 50 subrequests на вызов, 5 cron, 10 ms CPU. До ~20 сайтов — как есть; ~100 — шардить сбор (50 subrequests); ~500 — Workers Paid $5/мес и агрегаты. Данные за 190 дней скользящим окном, перезаписываются без дублей.

## Состояние на 11.12.2026

14 сайтов: 13 GSC (5 GB + 8 IT) + `rabonacasinorecensioni.com` (доступ у SA Lazy 2 есть, данных GSC пока нет). Первый сбор: **GSC 14/14, Bing 12/12, 6,4 с**. Bing отдаёт нули — подтверждено в кабинете Bing Webmaster («No pages found», Search Performance 0/0): это данные, а не ошибка панели.
