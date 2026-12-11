import { vi } from 'vitest';
import { FakeD1 } from './fakeD1.ts';
import { collect } from '../src/collect.ts';
import type { Env } from '../src/env.ts';
import { isoAdd } from '../src/util.ts';
import { sessionCookie } from '../src/auth.ts';

/** Реальная RSA-пара, чтобы прогнать путь JWT → importKey → sign. Токен-эндпоинт замокан. */
export const SA1 = 'sa@test.iam.gserviceaccount.com';
export const SA2 = 'second@test.iam.gserviceaccount.com';

export async function makeSa(email = SA1): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  let s = '';
  for (const b of der) s += String.fromCharCode(b);
  const b64 = btoa(s).replace(/(.{64})/g, '$1\n');
  return JSON.stringify({
    client_email: email,
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
    token_uri: 'https://oauth2.googleapis.com/token',
  });
}

export const TEST_SECRET = 'test-secret-0123456789-abcdefghijklmnopqrstuv';

/** Как [[ratelimit]] в wrangler.toml: 10 попыток в минуту на ключ (в тестах ключ = IP). */
export function fakeLimiter(limit = 10) {
  const hits = new Map<string, number>();
  return {
    async limit({ key }: { key: string }) {
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return { success: n <= limit };
    },
  };
}

/** Cookie-заголовок (только имя=значение) авторизованной сессии. */
export const session = (now = Date.now()): Promise<string> => sessionCookie(TEST_SECRET, now).then((c) => c.split(';')[0]);

/** env с авторизацией — секрет входа и счётчик попыток. */
export function withAuth<T extends object>(env: T): T & Env {
  return Object.assign(env, { AUTH_SECRET: TEST_SECRET, LOGIN_LIMIT: fakeLimiter() }) as T & Env;
}

export type GscFixture = Record<string, { days: number; impressions: number; queries?: [string, string, number, number, number][] }>;

/** byEmail — отдельный набор сайтов per service account (токен в моке = email); иначе один набор на всех. */
export function gscMock(sites: GscFixture, fail?: string, byEmail?: Record<string, GscFixture>) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init?.body));
      if (body.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return new Response('bad grant', { status: 400 });
      // проверяем claims JWT: iss = client_email, aud = token_uri, scope, exp ≈ +1 ч
      const b64 = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
      const [header, payload, sig] = (body.get('assertion') ?? '').split('.');
      const claims = JSON.parse(b64(payload));
      const h = JSON.parse(b64(header));
      if (h.alg !== 'RS256' || !/@test\.iam\.gserviceaccount\.com$/.test(claims.iss) || claims.aud !== 'https://oauth2.googleapis.com/token') return new Response('bad assertion', { status: 400 });
      if (!claims.scope?.includes('webmasters.readonly') || claims.exp - claims.iat !== 3600 || sig.length < 300) return new Response('bad claims', { status: 400 });
      return Response.json({ access_token: claims.iss }); // токен = email, чтобы мок различал аккаунты
    }
    const token = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer /, '') ?? '';
    const forToken = (byEmail && token in byEmail ? byEmail[token] : sites) as GscFixture;
    if (url.endsWith('/webmasters/v3/sites')) {
      return Response.json({ siteEntry: Object.keys(forToken).map((siteUrl) => ({ siteUrl, permissionLevel: siteUrl.includes('unverified') ? 'siteUnverifiedUser' : 'siteRestrictedUser' })) });
    }
    const m = /sites\/(.+)\/searchAnalytics\/query/.exec(url);
    if (m) {
      const site = decodeURIComponent(m[1]);
      if (site === fail) return new Response('permission denied', { status: 403 });
      const fx = forToken[site];
      if (!fx) return new Response('not found', { status: 404 });
      const body = JSON.parse(String(init?.body));
      if (body.dimensions?.length === 2) {
        const today = isoAdd(new Date().toISOString().slice(0, 10), -1);
        return Response.json({ rows: (fx.queries ?? []).map(([query, page, clicks, impressions, position]) => ({ keys: [query, page], clicks, impressions, position })) });
      }
      const { days, impressions } = fx;
      const today = isoAdd(new Date().toISOString().slice(0, 10), -1);
      return Response.json({ rows: Array.from({ length: days }, (_, i) => ({ keys: [isoAdd(today, -i)], clicks: impressions > 50 ? 1 : 0, impressions, position: 12 })) });
    }
    return new Response('unmocked ' + url, { status: 500 });
  };
}

/** byKeySuffix — сайты per API-ключ (по последних 4 символах ключа); иначе один набор на все ключи. */
export function bingMock(sites: string[], byKeySuffix?: Record<string, string[]>) {
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    const key = new URL(url).searchParams.get('apikey') ?? '';
    const own = byKeySuffix?.[Object.keys(byKeySuffix).find((sfx) => key.trim().endsWith(sfx)) ?? ''] ?? sites;
    if (url.includes('GetUserSites')) return Response.json({ d: own.map((u) => ({ Url: u, IsVerified: true })) });
    if (url.includes('GetRankAndTrafficStats')) {
      const site = new URL(url).searchParams.get('siteUrl')!;
      if (site.includes('broken')) return new Response('{"ErrorCode":4,"Message":"ThrottleUser"}', { status: 200 });
      const d = [{ Date: '/Date(1796774400000)/', Clicks: 1, Impressions: 20 }, { Date: '/Date(1796688000000)/', Clicks: 1, Impressions: 20 }]; // 09.12 и 08.12.2026
      return Response.json({ d: own.length === 1 ? d[0] : d }); // одиночный ответ Bing приходит объектом, не массивом
    }
    return new Response('unmocked ' + url, { status: 500 });
  };
}

export const combined = (gsc: ReturnType<typeof gscMock>, bing: ReturnType<typeof bingMock>) =>
  async (input: RequestInfo | URL, init?: RequestInit) => (String(input instanceof Request ? input.url : input).includes('bing.com') ? bing(input) : gsc(input, init));

/** Соде́ржит D1 двумя сайтами (данные с 11.11) — для тестов роутов воркера. */
export async function seededEnv(sa?: string): Promise<{ env: Env; db: FakeD1 }> {
  const db = new FakeD1();
  const env = withAuth({ DB: db.asD1(), GSC_SA_JSON: sa ?? (await makeSa()), BING_API_KEY: 'k' });
  vi.stubGlobal(
    'fetch',
    combined(
      gscMock({
        'sc-domain:a.co.uk': { days: 30, impressions: 40, queries: [['rolletto bonus', 'https://a.co.uk/bonus/', 0, 31, 10.6], ['<script>', 'https://a.co.uk/', 1, 5, 2]] },
        'https://www.b.com/': { days: 10, impressions: 120 },
      }),
      bingMock(['https://a.co.uk/', 'https://broken.com/'])
    )
  );
  await collect(env, new Date('2026-12-11T12:00:00Z'));
  vi.unstubAllGlobals();
  return { env, db };
}
