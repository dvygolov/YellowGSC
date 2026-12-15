// Node http ↔ Worker: запрос IncomingMessage → fetch Request → worker.fetch() (тот же обработчик, что был
// в Cloudflare) → Response → ServerResponse. Схема и хост берутся из того, что передал nginx.

import http from 'node:http';

const HOP_BY_HOP = /^(connection|keep-alive|proxy-authenticate|proxy-authorization|te|trailer|transfer-encoding|upgrade|host|content-length)$/i;
const BODY_LIMIT = 64 * 1024; // в панель ходят только формы входа — больше не бывает

function buildHeaders(rawHeaders) {
  const headers = new Headers();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i];
    const value = rawHeaders[i + 1];
    if (value === undefined || HOP_BY_HOP.test(name)) continue;
    try {
      headers.append(name, value);
    } catch {}
  }
  return headers;
}

async function readBody(req, limit = BODY_LIMIT) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * http.Server, где каждый запрос проходит worker.fetch(request, env, ctx) — как в Workers runtime.
 * @param {{ fetch(req: Request, env: any, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> }} worker
 * @param {Record<string, any>} env
 * @returns {import('node:http').Server}
 */
export function createServer(worker, env) {
  return http.createServer(async (req, res) => {
    try {
      // порт слушается только на 127.0.0.1, до него достукивается один nginx — его заголовкам можно верить
      const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() || 'http';
      const authority = req.headers.host || `127.0.0.1:${env.PORT || 80}`;
      const url = new URL(req.url || '/', `${proto}://${authority}`);
      const method = req.method || 'GET';
      const init = { method, headers: buildHeaders(req.rawHeaders || []) };
      if (method !== 'GET' && method !== 'HEAD') init.body = await readBody(req);
      const ctx = { waitUntil: (p) => Promise.resolve(p).catch((e) => console.error('[waitUntil]', e?.stack || e)) };
      const response = await worker.fetch(new Request(url, init), env, ctx);

      const headers = {};
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        headers[key] = value;
      });
      // несколько Set-Cookie нельзя сливать в один заголовок
      const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
      if (!response.body || method === 'HEAD') return res.end();
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      console.error('[http]', req.method, req.url, err?.stack || err);
      if (res.headersSent) return res.end();
      const status = err?.status === 413 ? 413 : err instanceof TypeError ? 400 : 500; // TypeError — Invalid URL из new URL()
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(status === 413 ? 'body too large' : status === 400 ? 'bad request' : 'internal error');
    }
  });
}
