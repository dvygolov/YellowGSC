import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../src/index.ts';
import { FakeD1 } from './fakeD1.ts';
import { TEST_SECRET, fakeLimiter, seededEnv, session, withAuth, combined, gscMock, bingMock } from './helpers.ts';
import { sessionCookie, hasSession, keyMatches, safeNext } from '../src/auth.ts';
import type { Env } from '../src/env.ts';

afterEach(() => vi.unstubAllGlobals());

const ctx = {} as ExecutionContext;
const ORIGIN = 'https://gsc.test';
const call = (env: Env, path: string, init: RequestInit = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, init), env, ctx);
const post = (env: Env, path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
  call(env, path, { method: 'POST', body: new URLSearchParams(form), headers });
const login = (env: Env, key: string, extra: Record<string, string> = {}, ip = '1.2.3.4') =>
  post(env, '/login', { key, ...extra }, { 'CF-Connecting-IP': ip });
const cookieOf = (res: Response): string => res.headers.get('Set-Cookie')?.split(';')[0] ?? '';

describe('вход в панель', () => {
  it('без сессии всё уходит на форму входа, с путём возврата в next', async () => {
    const env = withAuth({ DB: new FakeD1().asD1() });
    for (const path of ['/', '/?days=7', '/site/a.co.uk?days=28', '/nope']) {
      const res = await call(env, path);
      expect(res.status).toBe(303);
      expect(res.headers.get('Location')).toBe(`${ORIGIN}/login?next=${encodeURIComponent(path.slice(1) === '' ? '/' : path)}`);
    }
    const page = await call(env, '/login?next=%2Fsite%2Fa.co.uk');
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(page.headers.get('X-Frame-Options')).toBe('DENY');
    const html = await page.text();
    expect(html).toContain('<form class="login-card" method="post" action="/login">');
    expect(html).toContain('name="key" type="password"');
    expect(html).toContain('name="next" value="/site/a.co.uk"');
    expect(html).not.toContain('<div class="login-err">');
  });

  it('неверный ключ — 401 с сообщением, cookie не выдаётся', async () => {
    const res = await login(withAuth({ DB: new FakeD1().asD1() }), 'wrong');
    expect(res.status).toBe(401);
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(await res.text()).toContain('Неверный ключ');
  });

  it('верный ключ — cookie на 30 дней и возврат на next', async () => {
    const res = await login(withAuth({ DB: new FakeD1().asD1() }), `  ${TEST_SECRET}\n`, { next: '/site/a.co.uk?days=7' });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`${ORIGIN}/site/a.co.uk?days=7`);
    const cookie = res.headers.get('Set-Cookie') ?? '';
    expect(cookie).toMatch(/^ygsc_session=\d{10}\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/);
    expect(await hasSession(cookie.split(';')[0], TEST_SECRET)).toBe(true);
  });

  it('next — только внутренний путь', () => {
    expect(safeNext('/')).toBe('/');
    expect(safeNext('/?days=7&sort=ctr')).toBe('/?days=7&sort=ctr');
    for (const bad of ['//evil.com', '/\\evil.com', '/\nevil', '/a b', '/a\\b', 'a.co.uk', '', null, undefined]) expect(safeNext(bad)).toBe('/');
  });

  it('сессия открывает панель; выход стирает cookie в браузере', async () => {
    const { env } = await seededEnv();
    const cookie = await session();
    const home = await call(env, '/', { headers: { Cookie: cookie } });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('<title>YellowGSC · панель</title>');

    const out = await call(env, '/logout', { method: 'POST', headers: { Cookie: cookie } });
    expect(out.status).toBe(303);
    expect(out.headers.get('Location')).toBe(`${ORIGIN}/login`);
    expect(out.headers.get('Set-Cookie')).toMatch(/^ygsc_session=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Lax$/);
    // сессия без состояния: скопированная старая cookie действует до истечения срока — отозвать все можно только сменой секрета
    expect((await call(env, '/')).status).toBe(303);
    expect((await call(env, '/', { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await call(env, '/logout', { headers: { Cookie: cookie } })).status).toBe(405);
  });

  it('подделанная, чужая и просроченная cookie не подходят', async () => {
    const env = withAuth({ DB: new FakeD1().asD1() });
    const [exp, sig] = (await session()).split('=')[1].split('.');
    const forged = [`${Number(exp) + 86400}.${sig}`, `${exp}.${sig.slice(0, -2)}AA`, `${exp}.${sig.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'))}`];
    for (const raw of forged) {
      expect(await hasSession(`other=1; ygsc_session=${raw}`, TEST_SECRET)).toBe(false);
      expect((await call(env, '/', { headers: { Cookie: `ygsc_session=${raw}` } })).status).toBe(303);
    }
    const stale = await session(Date.now() - 31 * 24 * 3600 * 1000);
    expect(await hasSession(stale, TEST_SECRET)).toBe(false);
    expect(await hasSession(await session(), 'another-secret')).toBe(false); // сменили секрет — сессии умерли
    expect(await hasSession('ygsc_session=abc.def', TEST_SECRET)).toBe(false);
    expect(await hasSession(null, TEST_SECRET)).toBe(false);
    expect(await hasSession(await sessionCookie(TEST_SECRET), TEST_SECRET)).toBe(true);
  });

  it('больше 10 попыток за минуту с одного IP — 429 даже с верным ключом; с другого IP — нормально', async () => {
    const env = withAuth({ DB: new FakeD1().asD1() });
    for (let i = 0; i < 10; i++) expect((await login(env, `guess-${i}`)).status).toBe(401);
    const blocked = await login(env, TEST_SECRET);
    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain('Слишком много попыток');
    const elsewhere = await login(env, TEST_SECRET, {}, '5.6.7.8');
    expect(elsewhere.status).toBe(303);
    expect(cookieOf(elsewhere)).toMatch(/^ygsc_session=/);
  });

  it('без AUTH_SECRET панель закрыта целиком, включая /login', async () => {
    const env = { DB: new FakeD1().asD1(), LOGIN_LIMIT: fakeLimiter() } as Env;
    for (const path of ['/', '/login', '/site/a.co.uk']) {
      const res = await call(env, path);
      expect(res.status).toBe(503);
      expect(await res.text()).toContain('wrangler secret put AUTH_SECRET');
    }
    expect((await post(env, '/login', { key: '' })).status).toBe(503);
  });

  it('POST со своего origin проходит, с чужого — 403', async () => {
    const { env } = await seededEnv();
    const cookie = await session();
    expect((await post(env, '/refresh', {}, { Cookie: cookie, Origin: 'https://evil.com' })).status).toBe(403);
    expect((await post(env, '/login', { key: TEST_SECRET }, { Origin: 'https://evil.com' })).status).toBe(403);
    vi.stubGlobal('fetch', combined(gscMock({ 'sc-domain:a.co.uk': { days: 30, impressions: 40 } }), bingMock(['https://a.co.uk/'])));
    expect((await post(env, '/refresh', {}, { Cookie: cookie, Origin: ORIGIN })).status).toBe(303);
  });

  it('keyMatches — точное совпадение, без учёта лишних символов', async () => {
    expect(await keyMatches(TEST_SECRET, TEST_SECRET)).toBe(true);
    expect(await keyMatches(TEST_SECRET, TEST_SECRET + ' ')).toBe(false);
    expect(await keyMatches(TEST_SECRET, TEST_SECRET.toUpperCase())).toBe(false);
    expect(await keyMatches(TEST_SECRET, '')).toBe(false);
    expect(await keyMatches('', '')).toBe(true);
    expect(await keyMatches(TEST_SECRET, 'x'.repeat(600))).toBe(false);
  });
});
