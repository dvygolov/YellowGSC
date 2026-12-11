// Bing Webmaster API. Даёт клики и показы по дням на сайт; позиции на уровне сайта
// в GetRankAndTrafficStats нет (она только в тяжёлом GetQueryStats — его не тянем).
// Bing душит всплески, поэтому всё ходит только из cron, не из загрузки страницы.

const BASE = 'https://ssl.bing.com/webmaster/api.svc/json';

const unwrap = <T>(d: T | T[] | null | undefined): T[] => (Array.isArray(d) ? d : d ? [d as T] : []);

async function bingGet<T>(key: string, method: string, params: Record<string, string> = {}): Promise<T[]> {
  const qs = new URLSearchParams({ apikey: key, ...params });
  const res = await fetch(`${BASE}/${method}?${qs}`);
  const text = await res.text();
  if (!res.ok) throw new Error(`Bing ${method} ${res.status}: ${text.slice(0, 200)}`);
  let body: { d?: unknown; ErrorCode?: number; Message?: string } = {};
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`Bing ${method}: не JSON`);
  }
  if (body.ErrorCode !== undefined && body.d === undefined) throw new Error(`Bing ${method}: ${body.Message ?? body.ErrorCode}`);
  return unwrap(body.d as T);
}

export interface BingSite {
  url: string;
  host: string;
  verified: boolean;
}

export async function bingListSites(key: string): Promise<BingSite[]> {
  const sites = await bingGet<{ Url: string; IsVerified?: boolean }>(key, 'GetUserSites');
  return sites
    .filter((s) => s.Url && s.IsVerified !== false)
    .map((s) => ({ url: s.Url, host: new URL(s.Url).host, verified: true }));
}

/** `/Date(1755993600000)/` → `2025-08-24` */
export function parseBingDate(raw: string): string | null {
  const m = /\/Date\((\d+)\)\//.exec(raw ?? '');
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : null;
}

export interface DailyRow {
  date: string;
  clicks: number;
  impressions: number;
  position_sum: number;
}

export async function bingDaily(key: string, siteUrl: string, startDate: string): Promise<DailyRow[]> {
  const rows = await bingGet<{ Date: string; Clicks?: number; Impressions?: number }>(key, 'GetRankAndTrafficStats', { siteUrl });
  const out: DailyRow[] = [];
  for (const r of rows) {
    const date = parseBingDate(r.Date);
    if (!date || date < startDate) continue;
    out.push({ date, clicks: r.Clicks ?? 0, impressions: r.Impressions ?? 0, position_sum: 0 });
  }
  return out;
}
