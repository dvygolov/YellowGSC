// Точка входа панели: слушает 127.0.0.1:$PORT, наружу смотрит nginx (HTTPS-фронт), перед ним — Cloudflare.

import { loadEnv } from './config.js';
import { createServer } from './adapter.js';
import worker from '../src/index.ts';

const env = loadEnv();
const server = createServer(worker, env);

server.on('error', (err) => {
  console.error('[yellowgsc]', err?.stack || err);
  process.exit(1);
});

server.listen(env.PORT, env.HOST, () => {
  console.log(`[yellowgsc] listening on http://${env.HOST}:${env.PORT}, db=${env.DB_PATH}`);
});

async function shutdown(signal) {
  console.log(`[yellowgsc] ${signal}, shutting down`);
  server.close(async () => {
    await env.DB.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
