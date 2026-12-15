// Замена двух биндингов Workers, которых нет в Node: rate limiter (в wrangler.toml — [[unsafe.bindings]]
// type = "ratelimit") и статика ([assets] → ASSETS). Формы объектов — те же, что ждут src/auth.ts и src/index.ts.

import fsp from 'node:fs/promises';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * Не больше limit попыток за period секунд на ключ. Окно фиксированное, состояние в памяти процесса.
 * Форма — как у биндинга ratelimit в Workers.
 * @param {number} [limit]
 * @param {number} [period]
 * @returns {{ limit(input: { key: string }): Promise<{ success: boolean }> }}
 */
export function makeLimiter(limit = 10, period = 60) {
  const hits = new Map();
  return {
    async limit({ key }) {
      const now = Date.now();
      let h = hits.get(key);
      if (!h || now >= h.resetAt) {
        if (hits.size >= 10000) {
          for (const [k, v] of hits) if (now >= v.resetAt) hits.delete(k);
        }
        h = { count: 0, resetAt: now + period * 1000 };
        hits.set(key, h);
      }
      h.count += 1;
      return { success: h.count <= limit };
    },
  };
}

/**
 * Статика из каталога (public/), как [assets] в Worker: только GET/HEAD, только файлы, без выхода за каталог.
 * @param {string} dir
 * @returns {{ fetch(req: Request): Promise<Response> }}
 */
export function makeAssets(dir) {
  const root = path.resolve(dir);
  return {
    async fetch(req) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url).pathname);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }
      const full = path.resolve(root, `.${pathname}`);
      if (full !== root && !full.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
      let body;
      try {
        body = await fsp.readFile(full);
      } catch {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(req.method === 'HEAD' ? null : body, {
        status: 200,
        headers: {
          'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'public, max-age=60',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    },
  };
}
