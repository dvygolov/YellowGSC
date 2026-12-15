# YellowGSC

Одна страница со всеми сайтами портфеля: **Google Search Console + Bing Webmaster**. Клики, показы, CTR и позиция за 7 / 28 / 90 дней, дельты к предыдущему периоду той же длины, спарклайны. Клик по строке — график, striking distance (позиции 4–20) и топ запросов.

Интерфейс панели — на английском. Логотип — маска YellowTDS с золотым моноклем на правом глазу (собственная иконка, `public/logo.png`).

Без фреймворка и без OAuth: GSC читается service account'ами (RS256-JWT на Web Crypto), Bing — API-ключами. Код обработчика один и тот же для обоих вариантов запуска — сервера (боевой) и Cloudflare Worker (архив).

**[English version → README.en.md](README.en.md)**

> С 15.12.2026 панель живёт на сервере Yellow TDS (`94.131.49.183`, рядом с Yellow TDS и brands-panel): Node 26 + `node:sqlite`, systemd + nginx. Cloudflare остаётся DNS-прокси и TLS-фронт. Вход — ключ из KeePass `RefchatSDT/NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)`; cookie на 30 дней.

## Как устроено

```mermaid
flowchart LR
  U[Браузер] -->|HTTPS| CF[Cloudflare · proxied DNS]
  CF --> N[nginx · Let's Encrypt]
  N --> W[Node · server/http.mjs → src/index.ts]
  L[/login · ключ + HMAC-cookie/] --- W
  T[systemd timer · 00/06/12/18 UTC] --> C[server/collect.mjs → collect]
  R[Refresh · POST] --> C
  C -->|service account JWT| G[Search Console API]
  C -->|API key| B[Bing Webmaster API]
  C -->|upsert| D[(SQLite · daily / properties / runs)]
  W -->|только чтение| D
  W -->|клик по сайту · запросы| G
```

`src/` — логика, не зависит от места запуска (TypeScript, импорты с `.ts` — Node запускает нативно, без сборки):

- `src/index.ts` — гейт авторизации + роутер: `/` (таблица), `/site/<host>` (фрагмент детализации, живой запрос запросов), `/refresh` (POST), `/login`, `/logout`.
- `src/auth.ts` — вход одним ключом: тот же секрет (`AUTH_SECRET`) вводится в форму и подписывает cookie `<exp>.<HMAC-SHA256>`. Без секрета панель закрыта целиком (503 с подсказкой). 10 попыток/минуту с IP через rate limiter, сравнение по SHA-256, `HttpOnly; Secure; SameSite=Lax`, `next` — только внутренний путь.
- `src/collect.ts` — сбор: GSC под каждым service account, Bing под каждым ключом; `properties.gsc_sa` / `bing_key` запоминают, какой ключ видит сайт (live-запросы идут тем же ключом). `sc-domain:` выигрывает у URL-prefix, unverified-свойства отсеиваются.
- `src/report.ts` — чистая логика периодов: окно каждого источника заканчивается на его последней дате (у GSC и Bing разный лаг), `position_sum` → средневзвешенная позиция.
- `src/render.ts`, `src/style.ts` — HTML/CSS без фреймворка. Дизайн — токены YellowTDS: navy-фон, матричный дождь «01», стеклянные панели с зелёным свечением, Inter + JetBrains Mono.

`server/` — тонкий слой запуска под обычным Node: подменяет биндинги Workers, не трогая `src/`:

- `http.mjs` — точка входа панели (`node server/http.mjs`), `collect.mjs` — один запуск сбора для таймера, `import-d1.mjs` — разовый перенос данных из D1.
- `adapter.js` — `node:http` → `Request` → `worker.fetch()` → `Response` → `ServerResponse`. Слушает только `127.0.0.1`, до него достукивается один nginx, поэтому верит его `Host` и `X-Forwarded-Proto`. Тело POST — до 64 КБ.
- `d1.js` — API D1 (`prepare / bind / first / all / run / batch`) над `node:sqlite`: тот же SQL, включая `json_each` и `ON CONFLICT`; `batch` — одна транзакция.
- `bindings.js` — `makeLimiter` (замена `ratelimit`) и `makeAssets` (замена `[assets]`: статика из `public/`).
- `config.js` — читает `/etc/yellowgsc.env` (`YELLOWGSC_ENV_FILE`, переменные процесса важнее) и собирает объект `Env` с полями биндингов воркера.

Внешние API не дёргаются при загрузке таблицы: только таймер/Refresh и клик по сайту. Service account — отдельная идентичность без cookies и отпечатка; если Google начнёт резать по IP, это видно в шапке (`GSC 12/13` + ошибки).

## Сервер (боевой)

| Что | Где |
|---|---|
| Панель | `https://gsc.mirvo.cc` — Cloudflare (proxied, SSL **Full (strict)**) → nginx → `127.0.0.1:8789` |
| Хост | `root@94.131.49.183 -p 3333`, ключ `~/.ssh/keys/yellowtds_fh_ed25519`, Ubuntu 24.04, Node 26.15 (`/usr/local/bin/node`), без Docker |
| Код | `/var/www/gsc.mirvo.cc` — `root:root`, файлы 644; пишет только `data/` |
| Пользователь | `yellowgsc` (system, без shell), владелец `data/` и `/etc/yellowgsc.env` |
| База | `/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite` (WAL), схема — `schema.sql` |
| Секреты | `/etc/yellowgsc.env` — `0600 yellowgsc`; читает сам процесс, не systemd |
| Сервисы | `yellowgsc.service` (панель, `Restart=always`), `yellowgsc-collect.timer` → `yellowgsc-collect.service` (сбор, `flock` от наложения) |
| nginx | `/etc/nginx/sites-available/gsc.mirvo.cc` = `deploy/nginx-gsc.conf` |
| Сертификат | Let's Encrypt `gsc.mirvo.cc`, DNS-01 через Cloudflare (хуки `/usr/local/bin/cf-acme-auth.sh`, renew через certbot-таймер) |

Юниты и vhost лежат в `deploy/` — на сервере они установлены копиями в `/etc/systemd/system/` и `/etc/nginx/sites-available/`.

`/etc/yellowgsc.env`:

```ini
YELLOWGSC_DB=/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite
AUTH_SECRET=<ключ входа — KeePass «NRD Lazy 1/YellowGSC — ключ входа (gsc.mirvo.cc)»>
GSC_SA_JSON=[{...service account Lazy 1...},{...service account Lazy 2...}]
BING_API_KEY=<ключ Bing Lazy 1>,<ключ Bing Lazy 2>
HOST=127.0.0.1
PORT=8789
```

Значения читаются как есть: кавычки по краям снимаются, escape-последовательности не интерпретируются — поэтому `\n` внутри `private_key` остаётся `\n` до `JSON.parse`. Файл — в одну строку на переменную.

Отличия от варианта на Workers:

- Rate limit: `src/auth.ts` берёт IP из `CF-Connecting-IP` — за Cloudflare заголовок настоящий, у каждого посетителя свой счётчик. Локально без Cloudflare все попадают в один бакет `local`.
- «Свой origin» для POST — `https://gsc.mirvo.cc` из `Host` + `X-Forwarded-Proto` nginx.
- Сбор идёт в фоне процесса панели (Refresh) либо отдельным процессом таймера; одновременный доступ к SQLite — WAL + `busy_timeout`.

### Обновление кода

```bash
cd YellowGSC && npm test && npm run check
tar czf /tmp/yellowgsc.tgz --owner=0 --group=0 src public schema.sql server deploy package.json README.md README.en.md
scp -P 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 /tmp/yellowgsc.tgz root@94.131.49.183:/tmp/
ssh -p 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 root@94.131.49.183 '
  set -e; cd /var/www/gsc.mirvo.cc
  tar xzf /tmp/yellowgsc.tgz && rm /tmp/yellowgsc.tgz
  find . -path ./data -prune -o -type d -exec chmod 755 {} +   # владелец уже root:root из tar; data/ не трогаем
  find . -path ./data -prune -o -type f -exec chmod 644 {} +
  # если менялись юниты или vhost: install -m 644 deploy/*.service deploy/*.timer /etc/systemd/system/; systemctl daemon-reload
  systemctl restart yellowgsc && systemctl is-active yellowgsc'
```

Схема меняется редко; `schema.sql` идемпотентен (`CREATE TABLE IF NOT EXISTS`), применяется при каждом открытии базы.

### Эксплуатация

```bash
systemctl status yellowgsc                     # панель
journalctl -u yellowgsc -f                     # её лог
systemctl start yellowgsc-collect.service      # внеплановый сбор; journalctl -u yellowgsc-collect
systemctl list-timers yellowgsc-collect.timer  # следующий запуск
```

Бэкап без остановки сервиса:

```bash
node -e "const {DatabaseSync}=require('node:sqlite'); new DatabaseSync('/var/www/gsc.mirvo.cc/data/yellowgsc.sqlite').exec(\"VACUUM INTO '/var/www/gsc.mirvo.cc/data/backup-$(date +%F).sqlite'\")"
```

Место: база ~45 КБ на 190 дней истории, процесс панели ~37 МБ RSS, сбор — всплеск на 3–6 с. Порт 8789 (8788 занят brands-panel).

### Перенос данных из Cloudflare D1

Выгрузка и импорт (данные — только агрегаты панели, без секретов):

```bash
source tools/cf-env.sh
npx wrangler d1 export yellowgsc --remote -c wrangler.local.toml --output=/tmp/yellowgsc-d1.sql
scp -P 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 /tmp/yellowgsc-d1.sql root@94.131.49.183:/tmp/
ssh -p 3333 -i ~/.ssh/keys/yellowtds_fh_ed25519 root@94.131.49.183 \
  'cd /var/www/gsc.mirvo.cc && chmod 644 /tmp/yellowgsc-d1.sql && sudo -u yellowgsc node server/import-d1.mjs /tmp/yellowgsc-d1.sql && rm /tmp/yellowgsc-d1.sql'
```

`import-d1.mjs` исполняет дамп во временную базу и переливает строки в основную по именам колонок, `INSERT OR REPLACE` по ключам — повторный запуск безопасен. 15.12.2026 перенесено: `daily` 351, `properties` 14, `runs` 21.

## Вариант Cloudflare Worker (архив)

С 15.12.2026 воркер `yellowgsc` не обслуживает трафик и не запускается по cron: custom domain `gsc.mirvo.cc` отвязан, cron очищен. Скрипт, база D1 `yellowgsc` и секреты в аккаунте NRD Lazy 1 оставлены как архив. `wrangler.toml` больше не объявляет ни route, ни cron — деплой по нему ничего не переключит.

Чтобы вернуть вариант на воркере: вернуть в `wrangler.toml` `[[routes]]` с `custom_domain = true` и `[triggers]`, удалить A-запись `gsc` (Cloudflare не даёт держать её одновременно с custom domain), `npm run deploy:local`.

```bash
npm ci
npx wrangler login                                   # или source tools/cf-env.sh (токен из KeePass)
npx wrangler d1 create yellowgsc                     # id → database_id в wrangler.toml
npm run db:init
npx wrangler secret put AUTH_SECRET                   # длинная случайная строка — ключ входа и подпись cookie
npx wrangler secret put GSC_SA_JSON                   # JSON-ключ service account (Restricted в GSC) или JSON-массив ключей
npx wrangler secret put BING_API_KEY                  # ключ Bing Webmaster API, несколько — через запятую/пробел
npm run deploy                                        # создаст custom domain из wrangler.toml
```

Нюансы Cloudflare:

- Cron требует workers.dev-сабдомен аккаунта (один раз: `PUT /accounts/<id>/workers/subdomain` или открыть Workers & Pages в дашборде). Сам воркер на нём не публикуется (`workers_dev = false`).
- Rate limiter объявлен через `[[unsafe.bindings]]` — такой синтаксис у wrangler; warning про «experimental» нормален.
- Cloudflare Access **не используется**: включение Zero Trust даже на Free в этом аккаунте требует checkout с платёжным профилем. Поэтому вход внутри приложения.
- `database_id` в `wrangler.toml` — плейсхолдер; локальный `wrangler.local.toml` (не в git) подставляет реальный: `npm run deploy:local`, `npm run db:init:local`.

## Разработка

```bash
npm test           # vitest (50 тестов): периоды, сбор на фейковой D1, роуты, вход + server/: D1-обёртка под реальным collect, лимитер, статика, HTTP-адаптер
npm run check      # tsc для src и test (server/*.js — через JSDoc)
npm run preview    # HTML на синтетических данных → /tmp/gsc-panel-preview (включая login.html)
npm start          # серверный вариант локально: node server/http.mjs
npm run collect    # один сбор локально: node server/collect.mjs
npm run dev        # wrangler dev + локальная D1 (db:init один раз) — архивный вариант
```

Локальный запуск серверного варианта — как на сервере, но с временным env-файлом:

```bash
cat > /tmp/yellowgsc-dev.env <<'EOF'
AUTH_SECRET=dev
YELLOWGSC_DB=/tmp/yellowgsc-dev.sqlite
PORT=8789
EOF
YELLOWGSC_ENV_FILE=/tmp/yellowgsc-dev.env npm start
#curl -H 'Host: gsc.mirvo.cc' -H 'X-Forwarded-Proto: https' http://127.0.0.1:8789/login
```

Без `GSC_SA_JSON` / `BING_API_KEY` сбор пишет в `runs` строку с ошибками источников и завершается с кодом 1 — удобно проверять панель без внешних API.

`tools/` — машинные помощники: `cf-env.sh` (токен для wrangler из KeePass), `kpx.sh` (поле из KeePass без `\r\n`), `yf.sh` + `cf.py` + `yf.py` (вкладки YellowFox-профиля для веб-кабинетов Cloudflare/Bing; эндпоинт и python в `.local/yf.env`, не в git).

## Лимиты и масштаб

Сервер: 2 vCPU / 2 ГБ общий с Yellow TDS и brands-panel; сбор 14+12 сайтов — 3–6 с четыре раза в сутки, панель — чтение одной SQLite-таблицы. Данные за 190 дней скользящим окном, перезаписываются без дублей. До нескольких сотен сайтов — упирается в квоты GSC/Bing API на один service account, а не в сервер.

Ограничения Free-варианта на Worker (100k запросов/день, D1 500 МБ, 50 subrequests на вызов, 5 cron, 10 ms CPU) — в архивном README по истории коммитов.

## Состояние на 15.12.2026

14 сайтов: 13 GSC (5 GB + 8 IT) + `rabonacasinorecensioni.com` (доступ у SA Lazy 2 есть, данных GSC пока нет); Bing — 12. Перенос с Worker на сервер Yellow TDS: данные D1 импортированы, первый сбор на сервере — **GSC 14/14, Bing 12/12, 3,6 с** (на воркере было 6,2 с), таймер 00/06/12/18 UTC. Bing отдаёт нули — подтверждено в кабинете Bing Webmaster («No pages found», Search Performance 0/0): это данные, а не ошибка панели.
