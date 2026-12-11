-- Дневные агрегаты по сайтам. Один upsert-корзиной через json_each за источник.
-- position_sum = Σ(avgPosition × impressions) — для средневзвешенной позиции за период.
CREATE TABLE IF NOT EXISTS daily (
  site          TEXT    NOT NULL,
  date          TEXT    NOT NULL,
  source        TEXT    NOT NULL,
  clicks        INTEGER NOT NULL DEFAULT 0,
  impressions   INTEGER NOT NULL DEFAULT 0,
  position_sum  REAL    NOT NULL DEFAULT 0,
  PRIMARY KEY (site, date, source)
) WITHOUT ROWID;

-- gsc_sa / bing_key — какой именно ключ видит свойство: их может быть несколько (по кластеру),
-- и для живого запроса топ-запросов нужно знать, чей токен использовать.
CREATE TABLE IF NOT EXISTS properties (
  host       TEXT PRIMARY KEY,
  gsc_site   TEXT,
  gsc_sa     TEXT,
  bing_site  TEXT,
  bing_key   INTEGER,
  seen_at    TEXT NOT NULL
);

-- История запусков сбора: что удалось, что нет. Показывается в шапке панели.
CREATE TABLE IF NOT EXISTS runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at      TEXT    NOT NULL,
  gsc_sites   INTEGER NOT NULL,
  gsc_rows    INTEGER NOT NULL,
  gsc_errors  TEXT,
  bing_sites  INTEGER NOT NULL,
  bing_rows   INTEGER NOT NULL,
  bing_errors TEXT,
  duration_ms INTEGER NOT NULL
);
