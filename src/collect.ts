import type { Env } from './env.ts';
import { parseServiceAccounts, gscAccessToken, gscListSites, gscDaily, gscHost, type ServiceAccount } from './gsc.ts';
import { bingListSites, bingDaily } from './bing.ts';
import { ptDate, isoAdd, pool, errText } from './util.ts';

/** 90 дней периода + 90 дней предыдущего + запас на лаг GSC. Окно перезаливается целиком каждый запуск. */
export const WINDOW_DAYS = 190;

interface JsonRow {
  site: string;
  date: string;
  clicks: number;
  impressions: number;
  position_sum: number;
}

export interface Part {
  sites: number;
  rows: number;
  errors: string[];
}

export interface CollectResult {
  gsc: Part;
  bing: Part;
  durationMs: number;
}

const upsertDaily = (db: D1Database, source: 'gsc' | 'bing', rows: JsonRow[]) =>
  db
    .prepare(
      `INSERT INTO daily (site, date, source, clicks, impressions, position_sum)
       SELECT json_extract(value,'$.site'), json_extract(value,'$.date'), ?1,
              json_extract(value,'$.clicks'), json_extract(value,'$.impressions'), json_extract(value,'$.position_sum')
       FROM json_each(?2) WHERE true
       ON CONFLICT(site, date, source) DO UPDATE SET
         clicks = excluded.clicks, impressions = excluded.impressions, position_sum = excluded.position_sum`
    )
    .bind(source, JSON.stringify(rows));

/** Один запуск сбора: GSC + Bing → D1. Ошибки по сайтам не прерывают запуск, а попадают в runs. */
export async function collect(env: Env, now = new Date()): Promise<CollectResult> {
  const t0 = Date.now();
  const endDate = isoAdd(ptDate(now), -1);
  const startDate = isoAdd(endDate, -(WINDOW_DAYS - 1));
  interface Prop {
    host: string;
    gsc: string | null;
    gsc_sa: string | null;
    bing: string | null;
    bing_key: number | null;
  }
  const props = new Map<string, Prop>();
  const prop = (host: string) => {
    let p = props.get(host);
    if (!p) props.set(host, (p = { host, gsc: null, gsc_sa: null, bing: null, bing_key: null }));
    return p;
  };

  // ---------- GSC: по service account на кластер ----------
  const gsc: Part = { sites: 0, rows: 0, errors: [] };
  const gscRows: JsonRow[] = [];
  let gscAccounts: ServiceAccount[] = [];
  try {
    gscAccounts = env.GSC_SA_JSON?.trim() ? parseServiceAccounts(env.GSC_SA_JSON) : [];
  } catch (e) {
    gsc.errors.push(errText(e));
  }
  if (!env.GSC_SA_JSON?.trim()) gsc.errors.push('GSC_SA_JSON not set');
  if (gscAccounts.length) {
    // хост → свойство + чей токен; sc-domain побеждает URL-prefix того же хоста (данные по всему домену)
    const byHost = new Map<string, { site: string; sa: ServiceAccount; token: string }>();
    await pool(gscAccounts, 3, async (sa) => {
      try {
        const token = await gscAccessToken(sa);
        for (const { siteUrl } of await gscListSites(token)) {
          const h = gscHost(siteUrl);
          const cur = byHost.get(h);
          if (!cur || siteUrl.startsWith('sc-domain:')) byHost.set(h, { site: siteUrl, sa, token });
        }
      } catch (e) {
        gsc.errors.push(`${sa.client_email}: ${errText(e)}`);
      }
    });
    gsc.sites = byHost.size;
    const parts = await pool([...byHost], 5, async ([host, { site, sa, token }]) => {
      try {
        return { host, site, sa, rows: await gscDaily(token, site, startDate, endDate) };
      } catch (e) {
        gsc.errors.push(`${host}: ${errText(e)}`);
        return { host, site, sa, rows: [] };
      }
    });
    for (const p of parts) {
      prop(p.host).gsc = p.site;
      prop(p.host).gsc_sa = p.sa.client_email;
      for (const r of p.rows) gscRows.push({ site: p.host, ...r });
    }
    gsc.rows = gscRows.length;
  }

  // ---------- Bing: по API-ключу на кластер (через запятую/пробел/перенос) ----------
  const bing: Part = { sites: 0, rows: 0, errors: [] };
  const bingRows: JsonRow[] = [];
  const bingKeys = (env.BING_API_KEY ?? '').split(/[\s,;]+/).filter(Boolean);
  if (!bingKeys.length) bing.errors.push('BING_API_KEY not set');
  if (bingKeys.length) {
    const listings = await pool(bingKeys, 2, async (key, i) => {
      try {
        return { i, sites: await bingListSites(key) };
      } catch (e) {
        bing.errors.push(`Bing key #${i + 1}: ${errText(e)}`);
        return { i, sites: [] };
      }
    });
    const bingSites = new Map<string, { url: string; key: string; i: number }>();
    for (const { i, sites } of listings) for (const s of sites) if (!bingSites.has(s.host)) bingSites.set(s.host, { url: s.url, key: bingKeys[i], i });
    bing.sites = bingSites.size;
    const parts = await pool([...bingSites], 3, async ([host, { url, key, i }]) => {
      try {
        return { host, i, rows: await bingDaily(key, url, startDate) };
      } catch (e) {
        bing.errors.push(`${host}: ${errText(e)}`);
        return { host, i, rows: [] };
      }
    });
    for (const { host, i, rows } of parts) {
      prop(host).bing = bingSites.get(host)!.url;
      prop(host).bing_key = i + 1;
      for (const r of rows) bingRows.push({ site: host, ...r });
    }
    bing.rows = bingRows.length;
  }

  const ranAt = now.toISOString();
  await env.DB.batch([
    env.DB
      .prepare(
        `INSERT INTO properties (host, gsc_site, gsc_sa, bing_site, bing_key, seen_at)
         SELECT json_extract(value,'$.host'), json_extract(value,'$.gsc'), json_extract(value,'$.gsc_sa'),
                json_extract(value,'$.bing'), json_extract(value,'$.bing_key'), ?1
         FROM json_each(?2) WHERE true
         ON CONFLICT(host) DO UPDATE SET gsc_site = excluded.gsc_site, gsc_sa = excluded.gsc_sa,
           bing_site = excluded.bing_site, bing_key = excluded.bing_key, seen_at = excluded.seen_at`
      )
      .bind(ranAt, JSON.stringify([...props.values()])),
    upsertDaily(env.DB, 'gsc', gscRows),
    upsertDaily(env.DB, 'bing', bingRows),
    env.DB
      .prepare(
        `INSERT INTO runs (ran_at, gsc_sites, gsc_rows, gsc_errors, bing_sites, bing_rows, bing_errors, duration_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      )
      .bind(ranAt, gsc.sites, gsc.rows, gsc.errors.join('\n') || null, bing.sites, bing.rows, bing.errors.join('\n') || null, Date.now() - t0),
  ]);
  return { gsc, bing, durationMs: Date.now() - t0 };
}
