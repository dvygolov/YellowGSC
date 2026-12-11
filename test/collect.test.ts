import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../src/index.ts';
import { FakeD1 } from './fakeD1.ts';
import { makeSa, gscMock, bingMock, combined, seededEnv, session, withAuth, SA1, SA2 } from './helpers.ts';
import { collect, WINDOW_DAYS } from '../src/collect.ts';
import type { Env } from '../src/env.ts';
import { parseServiceAccount, gscHost } from '../src/gsc.ts';
import { parseBingDate } from '../src/bing.ts';

afterEach(() => vi.unstubAllGlobals());

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
// все запросы — с действующей сессией; сам вход проверяется в auth.test.ts
const get = async (path: string, env: Env, init: RequestInit = {}) =>
  worker.fetch(new Request(`http://gsc.test${path}`, { ...init, headers: { Cookie: await session(), ...(init.headers as Record<string, string> | undefined) } }), env, ctx);

describe('collect', () => {
  it('собирает GSC и Bing, перезаливает окно без дублей, пишет runs', async () => {
    const sa = await makeSa();
    const db = new FakeD1();
    const env = { DB: db.asD1(), GSC_SA_JSON: sa } as Env;
    const sites = { 'sc-domain:a.co.uk': { days: 30, impressions: 40 }, 'https://www.b.com/': { days: 10, impressions: 120 } };
    vi.stubGlobal('fetch', gscMock(sites, 'https://www.b.com/'));
    const r = await collect(env, new Date('2026-12-11T12:00:00Z'));
    expect(r.gsc.sites).toBe(2);
    expect(r.gsc.rows).toBe(30);
    expect(r.gsc.errors[0]).toMatch(/b\.com: GSC .*403/);
    expect(r.bing.errors[0]).toBe('BING_API_KEY not set');

    const daily = db.db.prepare('SELECT source, site, COUNT(*) AS n FROM daily GROUP BY source, site').all() as { source: string; site: string; n: number }[];
    expect(daily).toEqual([{ source: 'gsc', site: 'a.co.uk', n: 30 }]);
    const props = db.db.prepare('SELECT host, gsc_site, bing_site FROM properties ORDER BY host').all();
    expect(props).toEqual([
      { host: 'a.co.uk', gsc_site: 'sc-domain:a.co.uk', bing_site: null },
      { host: 'www.b.com', gsc_site: 'https://www.b.com/', bing_site: null },
    ]);
    const run = db.db.prepare('SELECT gsc_sites, gsc_rows, bing_errors FROM runs').get() as { gsc_sites: number; gsc_rows: number; bing_errors: string };
    expect(run).toMatchObject({ gsc_sites: 2, gsc_rows: 30, bing_errors: 'BING_API_KEY not set' });
    expect(WINDOW_DAYS).toBeGreaterThanOrEqual(181);

    // второй запуск с Bing: b.com больше не падает (+10 строк), дублей нет, поля свойств перезаписываются
    vi.stubGlobal('fetch', combined(gscMock(sites), bingMock(['https://a.co.uk/', 'https://broken.com/'])));
    const r2 = await collect({ ...env, BING_API_KEY: 'k' } as Env, new Date('2026-12-11T18:00:00Z'));
    expect(r2.bing.sites).toBe(2);
    expect(r2.bing.errors[0]).toMatch(/broken\.com: Bing .*ThrottleUser/);
    expect((db.db.prepare("SELECT COUNT(*) AS n FROM daily WHERE source='gsc'").get() as { n: number }).n).toBe(40);
    const bingRows = db.db.prepare("SELECT site, impressions FROM daily WHERE source='bing'").all() as { site: string; impressions: number }[];
    expect(bingRows).toEqual([
      { site: 'a.co.uk', impressions: 20 },
      { site: 'a.co.uk', impressions: 20 },
    ]);
    expect(db.db.prepare('SELECT bing_site FROM properties WHERE host=?').get('a.co.uk')).toEqual({ bing_site: 'https://a.co.uk/' });
  });

  it('два service account и два Bing-ключа сливаются в один портфель', async () => {
    const db = new FakeD1();
    const env = {
      DB: db.asD1(),
      GSC_SA_JSON: JSON.stringify([JSON.parse(await makeSa(SA1)), JSON.parse(await makeSa(SA2))]),
      BING_API_KEY: 'key-one-aaaa, key-two-bbbb\n',
    } as Env;
    vi.stubGlobal(
      'fetch',
      combined(
        gscMock({}, undefined, {
          [SA1]: { 'sc-domain:a.co.uk': { days: 5, impressions: 10 } },
          [SA2]: { 'https://b.com/': { days: 3, impressions: 7 } },
        }),
        bingMock([], { aaaa: ['https://a.co.uk/'], bbbb: ['https://b.com/'] })
      )
    );
    const r = await collect(env, new Date('2026-12-11T12:00:00Z'));
    expect(r.gsc.sites).toBe(2);
    expect(r.bing.sites).toBe(2);
    expect([...r.gsc.errors, ...r.bing.errors]).toEqual([]);
    const props = db.db.prepare('SELECT host, gsc_site, gsc_sa, bing_site, bing_key FROM properties ORDER BY host').all();
    expect(props).toEqual([
      { host: 'a.co.uk', gsc_site: 'sc-domain:a.co.uk', gsc_sa: SA1, bing_site: 'https://a.co.uk/', bing_key: 1 },
      { host: 'b.com', gsc_site: 'https://b.com/', gsc_sa: SA2, bing_site: 'https://b.com/', bing_key: 2 },
    ]);
    // Bing с одним сайтом на ключ отвечает объектом, а не массивом → 1 строка на ключ
    expect((db.db.prepare("SELECT COUNT(*) AS n FROM daily").get() as { n: number }).n).toBe(5 + 3 + 1 + 1);
  });

  it('непроверенные GSC-свойства отсеиваются', async () => {
    const db = new FakeD1();
    vi.stubGlobal('fetch', gscMock({ 'sc-domain:ok.co.uk': { days: 2, impressions: 5 }, 'sc-domain:unverified.co.uk': { days: 2, impressions: 5 } }));
    const r = await collect({ DB: db.asD1(), GSC_SA_JSON: await makeSa() } as Env, new Date('2026-12-11T12:00:00Z'));
    expect(r.gsc.sites).toBe(1);
    expect(db.db.prepare('SELECT host FROM properties').all()).toEqual([{ host: 'ok.co.uk' }]);
  });

  it('без секретов — не падает, а записывает ошибки в runs', async () => {
    const db = new FakeD1();
    const r = await collect({ DB: db.asD1() } as Env);
    expect(r.gsc.errors).toEqual(['GSC_SA_JSON not set']);
    expect(r.bing.errors).toEqual(['BING_API_KEY not set']);
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 1 });
  });
});

describe('роуты воркера', () => {
  it('GET / — таблица из D1, сортировка и период из query', async () => {
    const { env } = await seededEnv();
    const res = await get('/', env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('a.co.uk');
    expect(html).toContain('www.b.com');
    expect(html).toContain('broken.com');
    expect(html).not.toContain('undefined');
    expect(html).toMatch(/GSC 2\/2/);
    expect(html).toMatch(/Bing 1\/2/);
    // b.com: 120 показов × 10 дней > a.co.uk 40 × 30 по показам за 7 дней (обе внутри окна)
    const byImpr = await (await get('/?days=7&sort=impressions', env)).text();
    expect(byImpr.indexOf('www.b.com')).toBeLessThan(byImpr.indexOf('data-host="a.co.uk"'));
    expect(byImpr).toContain('class="on" href="/?days=7&amp;sort=impressions&amp;dir=asc"');
  });

  it('GET /site/<host> — фрагмент с живыми запросами, экранирование', async () => {
    const { env } = await seededEnv();
    vi.stubGlobal('fetch', gscMock({ 'sc-domain:a.co.uk': { days: 30, impressions: 40, queries: [['rolletto bonus', 'https://a.co.uk/bonus/', 0, 31, 10.6]] } }));
    const res = await get('/site/a.co.uk?days=28', env);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Striking distance');
    expect(html).toContain('rolletto bonus');
    expect(html).toContain('/bonus');
    expect(html).toContain('clicks and impressions per day');

    vi.stubGlobal('fetch', gscMock({ 'sc-domain:a.co.uk': { days: 30, impressions: 40, queries: [['<script>alert(1)</script>', 'https://a.co.uk/?a=1&b=2', 1, 5, 2]] } }));
    const xss = await (await get('/site/a.co.uk', env)).text();
    expect(xss).not.toContain('<script>alert(1)');
    expect(xss).toContain('&lt;script&gt;');
  });

  it('GET /site/<host> — сайта нет в GSC / ошибка API / чужой хост', async () => {
    const { env } = await seededEnv();
    const none = await (await get('/site/broken.com', env)).text();
    expect(none).toContain('is not in Search Console');
    expect(none).toContain('broken.com');
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 500 }));
    const err = await (await get('/site/a.co.uk', env)).text();
    expect(err).toContain('Search Console: ');
    expect(err).toContain('500');
  });

  it('POST /refresh — собирает и редиректит назад; GET больше не собирает', async () => {
    const { env, db } = await seededEnv();
    expect((await get('/refresh', env)).status).toBe(405);
    expect((db.db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n).toBe(1);
    vi.stubGlobal('fetch', combined(gscMock({ 'sc-domain:a.co.uk': { days: 30, impressions: 40 } }), bingMock(['https://a.co.uk/']))); // без реальной сети
    const res = await get('/refresh', env, { method: 'POST', headers: { Origin: 'http://gsc.test' } });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('http://gsc.test/');
    expect((db.db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n).toBe(2);
  });

  it('шапка таблицы: GSC и Bing, колонки Bing со своими заголовками', async () => {
    const { env } = await seededEnv();
    const h = await (await get('/', env)).text();
    const [head, second] = /<thead>([\s\S]*?)<\/thead>/.exec(h)![1].split('<tr>').slice(1);
    expect(head).toContain('>GSC</th>');
    expect(head).toContain('>Bing</th>');
    expect(head).not.toContain('as of');
    expect((second.match(/<th/g) ?? []).length).toBe(6); // 4 GSC + 2 Bing; лишняя пустая ячейка сдвигала заголовки Bing на колонку вправо
    expect(second).toContain('<th class="r sep"><a class="" href="/?days=28&amp;sort=bing_clicks&amp;dir=desc">Clicks</a></th>');
  });

  it('в шапке — форма Refresh (POST) и выход', async () => {
    const { env } = await seededEnv();
    const h = await (await get('/', env)).text();
    expect(h).toContain('<form method="post" action="/refresh">');
    expect(h).toContain('<form method="post" action="/logout">');
    expect(h).not.toContain('href="/refresh"');
  });

  it('пустая D1 — подсказка нажать Refresh, не 500', async () => {
    const res = await get('/', withAuth({ DB: new FakeD1().asD1() }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Hit Refresh');
  });
});

describe('парсеры', () => {
  it('service account', () => {
    expect(() => parseServiceAccount('{}')).toThrow(/service account/);
    expect(parseServiceAccount('{"client_email":"a@b","private_key":"k"}').token_uri).toBe('https://oauth2.googleapis.com/token');
  });
  it('gscHost', () => {
    expect(gscHost('sc-domain:x.co.uk')).toBe('x.co.uk');
    expect(gscHost('https://www.x.com/')).toBe('www.x.com');
  });
  it('parseBingDate', () => {
    expect(parseBingDate('/Date(1795824000000)/')).toBe('2026-11-28');
    expect(parseBingDate('garbage')).toBeNull();
  });
});
