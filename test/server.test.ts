// Серверный слой (server/): D1-обёртка на node:sqlite под реальным collect(), замены биндингов Workers
// и HTTP-адаптер node:http → worker.fetch — тот же обработчик, что работает в Cloudflare Worker.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openD1 } from '../server/d1.js';
import { makeAssets, makeLimiter } from '../server/bindings.js';
import { loadEnv, parseEnvFile, ROOT } from '../server/config.js';
import { createServer } from '../server/adapter.js';
import worker from '../src/index.ts';
import type { Env } from '../src/env.ts';
import { bingMock, combined, gscMock, makeSa, session, TEST_SECRET, withAuth } from './helpers.ts';
import { collect } from '../src/collect.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'ygsc-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SCHEMA = path.join(ROOT, 'schema.sql');

describe('server/d1 — node:sqlite вместо D1', () => {
  const db = openD1(path.join(dir, 'd1.sqlite'), SCHEMA);

  it('collect() пишет в базу теми же SQL (json_each, ON CONFLICT), повторный запуск не дублит', async () => {
    const env = withAuth<Record<string, unknown>>({ DB: db, GSC_SA_JSON: await makeSa(), BING_API_KEY: 'k' }) as Env;
    vi.stubGlobal(
      'fetch',
      combined(gscMock({ 'sc-domain:a.co.uk': { days: 12, impressions: 40 } }), bingMock(['https://a.co.uk/']))
    );
    try {
      await collect(env, new Date('2026-12-11T12:00:00Z'));
      await collect(env, new Date('2026-12-11T18:00:00Z'));
    } finally {
      vi.unstubAllGlobals();
    }
    const daily = await db.prepare("SELECT COUNT(*) AS n FROM daily WHERE source = 'gsc'").first<number>('n');
    expect(daily).toBe(12);
    const props = await db.prepare('SELECT host, gsc_sa, bing_site, bing_key FROM properties').all();
    expect(props.results).toEqual([{ host: 'a.co.uk', gsc_sa: 'sa@test.iam.gserviceaccount.com', bing_site: 'https://a.co.uk/', bing_key: 1 }]);
    const runs = await db.prepare('SELECT gsc_sites, gsc_rows, bing_sites, bing_rows FROM runs ORDER BY id').all();
    expect(runs.results).toEqual([
      { gsc_sites: 1, gsc_rows: 12, bing_sites: 1, bing_rows: 1 }, // Bing на один сайт отвечает объектом с одной датой
      { gsc_sites: 1, gsc_rows: 12, bing_sites: 1, bing_rows: 1 },
    ]);
  });

  it('batch — одна транзакция: ошибка в любой инструкции откатывает всё', async () => {
    await expect(
      db.batch([
        db.prepare("INSERT INTO daily VALUES ('x.com', '2026-12-01', 'gsc', 1, 2, 3)"),
        db.prepare('INSERT INTO runs (nope) VALUES (1)'),
      ])
    ).rejects.toThrow();
    expect(await db.prepare("SELECT COUNT(*) AS n FROM daily WHERE site = 'x.com'").first<number>('n')).toBe(0);
  });

  it('bind(undefined) → NULL, first(column) → значение колонки', async () => {
    await db.prepare("INSERT INTO properties (host, gsc_site, seen_at) VALUES ('x.com', ?, '2026-12-11T00:00:00Z')").bind(undefined).run();
    const row = await db.prepare("SELECT host, gsc_site FROM properties WHERE host = 'x.com'").first<{ host: string; gsc_site: null }>();
    expect(row).toEqual({ host: 'x.com', gsc_site: null });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM properties WHERE host = 'x.com'").first<number>('n')).toBe(1);
  });
});

describe('server/bindings — замены биндингов Workers', () => {
  it('makeLimiter: limit попыток за окно, дальше отказ; новое окно сбрасывает счёт', async () => {
    const lim = makeLimiter(3, 0.05);
    const r1 = [];
    for (let i = 0; i < 5; i++) r1.push((await lim.limit({ key: 'ip' })).success);
    expect(r1).toEqual([true, true, true, false, false]);
    expect((await lim.limit({ key: 'other' })).success).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect((await lim.limit({ key: 'ip' })).success).toBe(true);
  });

  it('makeAssets: файлы из public/ с типом, без выхода за каталог, только GET/HEAD', async () => {
    const assets = makeAssets(path.join(ROOT, 'public'));
    const get = (p: string, method = 'GET') => assets.fetch(new Request(`https://gsc.example${p}`, { method }));
    const logo = await get('/logo.png');
    expect(logo.status).toBe(200);
    expect(logo.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await logo.arrayBuffer()).equals(readFileSync(path.join(ROOT, 'public/logo.png')))).toBe(true);
    const robots = await get('/robots.txt');
    expect(robots.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await robots.text()).toContain('Disallow: /');
    expect((await get('/logo.png', 'HEAD')).status).toBe(200);
    expect((await get('/nope.png')).status).toBe(404);
    expect((await get('/logo.png', 'POST')).status).toBe(405);
    expect((await get('/..%2fpackage.json')).status).toBe(403);
    expect((await get('/%zz')).status).toBe(400);
  });
});

describe('server/config — файл окружения', () => {
  const file = path.join(dir, 'test.env');
  const sa = [{ client_email: 'a@b.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n' }];
  beforeAll(() => {
    writeFileSync(file, ['# комментарий', '', 'AUTH_SECRET="quoted value"', `GSC_SA_JSON=${JSON.stringify(sa)}`, 'EMPTY=', `YELLOWGSC_DB=${path.join(dir, 'env.sqlite')}`, 'PORT=0'].join('\n'));
  });

  it('значение как есть: кавычки по краям снимаются, "\\n" внутри JSON не превращается в перенос', () => {
    const vars = parseEnvFile(file);
    expect(vars.AUTH_SECRET).toBe('quoted value');
    expect(JSON.parse(vars.GSC_SA_JSON)).toEqual(sa);
    expect(vars.EMPTY).toBe('');
    expect(vars).not.toHaveProperty('# комментарий');
    expect(parseEnvFile(path.join(dir, 'missing.env'))).toEqual({});
  });

  it('loadEnv: база по пути из файла со схемой, bind LOGIN_LIMIT, порт; переменные процесса важнее файла', async () => {
    const prevFile = process.env.YELLOWGSC_ENV_FILE;
    const prevPort = process.env.PORT;
    process.env.YELLOWGSC_ENV_FILE = file;
    process.env.PORT = '9001';
    try {
      const env = loadEnv({ fresh: true });
      expect(env.PORT).toBe(9001);
      expect(env.DB_PATH).toBe(path.join(dir, 'env.sqlite'));
      expect(env.AUTH_SECRET).toBe('quoted value');
      expect((await env.LOGIN_LIMIT.limit({ key: 'k' })).success).toBe(true);
      const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string }>();
      expect(tables.results.map((r) => r.name).filter((n) => !String(n).startsWith('sqlite_'))).toEqual(['daily', 'properties', 'runs']);
      expect(env.ASSETS).toHaveProperty('fetch');
      await env.DB.close();
    } finally {
      if (prevFile === undefined) delete process.env.YELLOWGSC_ENV_FILE;
      else process.env.YELLOWGSC_ENV_FILE = prevFile;
      if (prevPort === undefined) delete process.env.PORT;
      else process.env.PORT = prevPort;
    }
  });
});

describe('server/adapter — node:http → worker.fetch', () => {
  const db = openD1(path.join(dir, 'http.sqlite'), SCHEMA);
  const env: Record<string, unknown> = {
    DB: db,
    ASSETS: makeAssets(path.join(ROOT, 'public')),
    LOGIN_LIMIT: makeLimiter(10, 60),
    AUTH_SECRET: TEST_SECRET,
    HOST: '127.0.0.1',
    PORT: 0,
  };
  let base = '';
  const server = createServer(worker, env);
  // X-Forwarded-Proto от nginx: панель за HTTPS, поэтому Origin у POST — https
  const origin = () => base.replace('http:', 'https:');

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await db.close();
  });

  const get = (p: string, headers: Record<string, string> = {}) =>
    fetch(base + p, { headers: { 'X-Forwarded-Proto': 'https', ...headers }, redirect: 'manual' });
  const post = (p: string, body: string, headers: Record<string, string> = {}) =>
    fetch(base + p, { method: 'POST', body, headers: { 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, redirect: 'manual' });

  it('без сессии панель закрыта: / → /login, страница входа отдаётся', async () => {
    const r = await get('/');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`${origin()}/login?next=%2F`); // редиректы в приложении абсолютные
    const login = await get('/login?next=%2F');
    expect(login.status).toBe(200);
    expect(login.headers.get('cache-control')).toBe('no-store');
    expect(await login.text()).toContain('Access key');
  });

  it('POST /login: тело формы доходит, неверный ключ — 401, верный — 303 и cookie сессии', async () => {
    const bad = await post('/login', 'key=wrong&next=%2F');
    expect(bad.status).toBe(401);
    expect(await bad.text()).toContain('Wrong key');
    const ok = await post('/login', `key=${encodeURIComponent(TEST_SECRET)}&next=%2F`);
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe(`${origin()}/`);
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith('ygsc_session=')) ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    const home = await get('/', { Cookie: cookie.split(';')[0] });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Refresh');
  });

  it('POST только со своего origin', async () => {
    const cookie = await session();
    const foreign = await post('/logout', '', { Cookie: cookie, Origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    const same = await post('/logout', '', { Cookie: cookie, Origin: origin() });
    expect(same.status).toBe(303);
    expect(same.headers.get('location')).toBe(`${origin()}/login`);
  });

  it('статика и детали запроса: /logo.png с сессией, HEAD без тела, 404', async () => {
    const cookie = await session();
    const logo = await get('/logo.png', { Cookie: cookie });
    expect(logo.status).toBe(200);
    expect(logo.headers.get('content-type')).toBe('image/png');
    expect(logo.headers.get('x-content-type-options')).toBe('nosniff');
    const head = await fetch(base + '/login', { method: 'HEAD', headers: { 'X-Forwarded-Proto': 'https' } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    const missing = await get('/site/%E0%A4%A', { Cookie: cookie }); // битая escape-последовательность в пути
    expect(missing.status).toBe(500);
  });

  it('POST /refresh запускает сбор в фоне процесса: без ключей — строка runs с ошибками источников', async () => {
    const cookie = await session();
    const r = await post('/refresh', '', { Cookie: cookie, Origin: origin() });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`${origin()}/`);
    const run = await db.prepare('SELECT gsc_sites, bing_sites, gsc_errors, bing_errors FROM runs ORDER BY id DESC LIMIT 1').first();
    expect(run).toMatchObject({ gsc_sites: 0, bing_sites: 0, gsc_errors: 'GSC_SA_JSON not set', bing_errors: 'BING_API_KEY not set' });
  });

  it('rate limit: 10 попыток в минуту с одного IP (CF-Connecting-IP), 11-я — 429; другой IP не задет', async () => {
    const ip = { 'CF-Connecting-IP': '203.0.113.7' };
    const codes = [];
    for (let i = 0; i < 10; i++) codes.push((await post('/login', 'key=wrong', ip)).status);
    const extra = await post('/login', `key=${encodeURIComponent(TEST_SECRET)}`, ip);
    codes.push(extra.status);
    expect(codes).toEqual([...Array(10).fill(401), 429]);
    expect(await extra.text()).toContain('Too many attempts');
    expect((await post('/login', 'key=wrong', { 'CF-Connecting-IP': '203.0.113.8' })).status).toBe(401);
  });

  it('без AUTH_SECRET панель закрыта целиком (503)', async () => {
    const prev = env.AUTH_SECRET;
    env.AUTH_SECRET = undefined;
    try {
      const r = await get('/');
      expect(r.status).toBe(503);
    } finally {
      env.AUTH_SECRET = prev;
    }
  });
});
