// Разовый перенос данных из Cloudflare D1 на сервер (SQLite).
//   node server/import-d1.mjs <dump.sql> [db.sqlite]
// dump.sql — результат `wrangler d1 export yellowgsc --remote --output=dump.sql`.
// Без пути базы берётся YELLOWGSC_DB из файла окружения (иначе data/yellowgsc.sqlite в каталоге проекта).
//
// Дамп исполняется во временную базу, оттуда строки переливаются в основную (схема основной — из schema.sql,
// колонки сопоставляются по именам). Повторный запуск безопасен: конфликты по ключам заменяются.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadEnv, ROOT } from './config.js';

const TABLES = ['properties', 'runs', 'daily'];

const args = process.argv.slice(2);
const dumpFile = args[0];
if (!dumpFile) {
  console.error('usage: node server/import-d1.mjs <dump.sql> [db.sqlite]');
  process.exit(2);
}

const env = args[1] ? null : loadEnv();
const raw = env ? env.DB._raw : new DatabaseSync(path.resolve(args[1]));
if (!env) raw.exec(fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8'));
const dbPath = env ? env.DB_PATH : path.resolve(args[1]);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ygsc-d1-'));
const dumpDb = path.join(tmp, 'dump.sqlite');
const count = (db, t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const columns = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);

let ok = false;
try {
  const src = new DatabaseSync(dumpDb);
  src.exec(fs.readFileSync(dumpFile, 'utf8'));
  const present = new Set(src.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const missing = TABLES.filter((t) => !present.has(t));
  if (missing.length) throw new Error(`в дампе нет таблиц: ${missing.join(', ')} (это дамп другой базы?)`);

  raw.prepare('ATTACH DATABASE ? AS d1dump').run(dumpDb);
  raw.exec('BEGIN');
  try {
    const summary = {};
    for (const t of TABLES) {
      const target = columns(raw, t);
      const source = new Set(columns(src, t));
      const cols = target.filter((c) => source.has(c));
      const lost = target.filter((c) => !source.has(c));
      if (lost.length) throw new Error(`${t}: в дампе нет колонок ${lost.join(', ')}`);
      raw.exec(`INSERT OR REPLACE INTO ${t} (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM d1dump.${t}`);
      summary[t] = { dump: count(src, t), db: count(raw, t) };
    }
    raw.exec('COMMIT');
    for (const t of TABLES) if (summary[t].dump !== summary[t].db) throw new Error(`${t}: в дампе ${summary[t].dump} строк, в базе ${summary[t].db}`);
    console.log(JSON.stringify({ db: dbPath, imported: summary }));
    ok = true;
  } catch (e) {
    try {
      raw.exec('ROLLBACK');
    } catch {}
    throw e;
  } finally {
    raw.exec('DETACH DATABASE d1dump');
  }
} catch (err) {
  console.error('[import-d1]', err?.message || err);
  process.exitCode = 1;
} finally {
  if (env) await env.DB.close();
  else raw.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!ok) console.error('[import-d1] база не изменена');
}
