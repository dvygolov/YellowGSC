export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Секрет входа (secret): его вводят на /login, им же подписана cookie сессии. Без него панель закрыта */
  AUTH_SECRET?: string;
  /** Ограничитель попыток входа с одного IP (wrangler.toml → [[unsafe.bindings]] type = "ratelimit") */
  LOGIN_LIMIT: RateLimit;
  /** JSON-ключ service account (secret) */
  GSC_SA_JSON?: string;
  /** Ключ Bing Webmaster API (secret) */
  BING_API_KEY?: string;
}
