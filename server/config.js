// Конфигурация серверного процесса YellowGSC: файл окружения + база + биндинги.
// Имена секретов — те же, что были у Worker (src/env.ts): AUTH_SECRET, GSC_SA_JSON, BING_API_KEY.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openD1 } from './d1.js';
import { makeAssets, makeLimiter } from './bindings.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_ENV_FILE = '/etc/yellowgsc.env';
export const DEFAULT_PORT = 8789;

/**
 * KEY=VALUE по строке. Значение берётся как есть, без escape-последовательностей — только парные кавычки
 * по краям снимаются. Поэтому JSON-ключ service account с "\n" внутри остаётся без искажений.
 * Файл читает сам процесс (не systemd EnvironmentFile: тот разбирает кавычки и бэкслэши иначе).
 */
/** @param {string} file @returns {Record<string, string>} */
export function parseEnvFile(file) {
  /** @type {Record<string, string>} */
  const out = {};
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/**
 * Переменные процесса имеют приоритет над файлом (тесты, разовый запуск).
 * Возвращает объект с теми же полями, что Env у Worker (src/env.ts): DB, ASSETS, LOGIN_LIMIT, AUTH_SECRET, GSC_SA_JSON, BING_API_KEY.
 */
function buildEnv() {
  const vars = parseEnvFile(process.env.YELLOWGSC_ENV_FILE || DEFAULT_ENV_FILE);
  for (const key of ['YELLOWGSC_DB', 'AUTH_SECRET', 'GSC_SA_JSON', 'BING_API_KEY', 'HOST', 'PORT']) {
    if (process.env[key] !== undefined) vars[key] = process.env[key];
  }

  const dbPath = path.resolve(vars.YELLOWGSC_DB || path.join(ROOT, 'data', 'yellowgsc.sqlite'));
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  return {
    DB_PATH: dbPath,
    DB: openD1(dbPath, path.join(ROOT, 'schema.sql')),
    ASSETS: makeAssets(path.join(ROOT, 'public')),
    LOGIN_LIMIT: makeLimiter(10, 60), // как ratelimit в wrangler.toml: 10 попыток за 60 с
    HOST: vars.HOST || '127.0.0.1',
    PORT: Number(vars.PORT || DEFAULT_PORT),
    // секреты — с именами Worker-байндингов; пустое или отсутствующее значение = не задано
    AUTH_SECRET: vars.AUTH_SECRET || undefined,
    GSC_SA_JSON: vars.GSC_SA_JSON || undefined,
    BING_API_KEY: vars.BING_API_KEY || undefined,
  };
}

/** @type {ReturnType<typeof buildEnv> | null} */
let cache = null;

/** @param {{ fresh?: boolean }} [options] */
export function loadEnv({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  cache = buildEnv();
  return cache;
}
