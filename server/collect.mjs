// Один запуск сбора: вызывается systemd-таймером каждые 6 часов — вместо cron воркера.
// Каждая команда «Refresh» в панели делает то же самое, но внутри процесса сервера.

import { loadEnv } from './config.js';
import { collect } from '../src/collect.ts';

const env = loadEnv();
try {
  const r = await collect(env);
  console.log(
    `[collect] GSC ${r.gsc.sites} sites, ${r.gsc.rows} rows; Bing ${r.bing.sites} sites, ${r.bing.rows} rows; ${r.durationMs} ms`
  );
  for (const e of [...r.gsc.errors, ...r.bing.errors]) console.log(`[collect] ! ${e}`);
  // ошибки отдельных сайтов записаны в runs и видны в шапке панели; неудача обоих источников целиком — ошибка юнита
  if (!r.gsc.sites && !r.bing.sites) process.exitCode = 1;
} catch (err) {
  console.error('[collect] fatal', err?.stack || err);
  process.exitCode = 1;
} finally {
  await env.DB.close().catch(() => {});
}
