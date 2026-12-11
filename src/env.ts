export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** JSON-ключ service account (secret) */
  GSC_SA_JSON?: string;
  /** Ключ Bing Webmaster API (secret) */
  BING_API_KEY?: string;
}
