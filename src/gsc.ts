// Google Search Console через service account: JWT (RS256, Web Crypto) → access token → API.
// Область только на чтение — панель ничего не отправляет в Google.

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

export function parseServiceAccount(json: string): ServiceAccount {
  const o = JSON.parse(json) as Record<string, unknown>;
  if (typeof o.client_email !== 'string' || typeof o.private_key !== 'string') {
    throw new Error('GSC_SA_JSON: это не JSON-ключ service account (нет client_email/private_key)');
  }
  return {
    client_email: o.client_email,
    private_key: o.private_key,
    token_uri: typeof o.token_uri === 'string' ? o.token_uri : 'https://oauth2.googleapis.com/token',
  };
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function pemToDer(pem: string): Uint8Array {
  const bin = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function gscAccessToken(sa: ServiceAccount): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const input = `${b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))}.${b64url(
    enc.encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        aud: sa.token_uri,
        iat,
        exp: iat + 3600,
      })
    )
  )}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(input)));
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${input}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`GSC token ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('GSC token: пустой ответ');
  return body.access_token;
}

const API = 'https://searchconsole.googleapis.com/webmasters/v3';

async function gscFetch<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`GSC ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

export async function gscListSites(token: string): Promise<string[]> {
  const r = await gscFetch<{ site?: { siteUrl: string }[] }>(token, 'sites/list');
  return (r.site ?? []).map((s) => s.siteUrl);
}

/** sc-domain:example.com → example.com; https://www.example.com/x/ → www.example.com */
export function gscHost(siteUrl: string): string {
  if (siteUrl.startsWith('sc-domain:')) return siteUrl.slice('sc-domain:'.length);
  return new URL(siteUrl).host;
}

export interface DailyRow {
  date: string;
  clicks: number;
  impressions: number;
  position_sum: number;
}

export async function gscDaily(token: string, siteUrl: string, startDate: string, endDate: string): Promise<DailyRow[]> {
  const r = await gscFetch<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(
    token,
    `sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    { method: 'POST', body: JSON.stringify({ startDate, endDate, dimensions: ['date'], rowLimit: 25000 }) }
  );
  return (r.rows ?? []).map((x) => ({
    date: x.keys?.[0] ?? '',
    clicks: x.clicks ?? 0,
    impressions: x.impressions ?? 0,
    position_sum: (x.position ?? 0) * (x.impressions ?? 0),
  }));
}

export interface QueryRow {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  position_sum: number;
}

/** query × page за период — для топ-запросов и striking distance по клику на сайт. */
export async function gscQueries(token: string, siteUrl: string, startDate: string, endDate: string): Promise<QueryRow[]> {
  const r = await gscFetch<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(
    token,
    `sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    { method: 'POST', body: JSON.stringify({ startDate, endDate, dimensions: ['query', 'page'], rowLimit: 1000 }) }
  );
  return (r.rows ?? []).map((x) => ({
    query: x.keys?.[0] ?? '',
    page: x.keys?.[1] ?? '',
    clicks: x.clicks ?? 0,
    impressions: x.impressions ?? 0,
    position_sum: (x.position ?? 0) * (x.impressions ?? 0),
  }));
}
