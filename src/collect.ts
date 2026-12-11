import type { Env } from './env.ts';
import { parseServiceAccount, gscAccessToken, gscListSites, gscDaily, gscHost } from './gsc.ts';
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
  const props = new Map<string, { host: string; gsc: string | null; bing: string | null }>();
  const prop = (host: string) => {
    let p = props.get(host);
    if (!p) props.set(host, (p = { host, gsc: null, bing: null }));
    return p;
  };

  const gsc: Part = { sites: 0, rows: 0, errors: [] };
  const gscRows: JsonRow[] = [];
  if (!env.GSC_SA_JSON) gsc.errors.push('GSC_SA_JSON not set');
  else {
    try {
      const token = await gscAccessToken(parseServiceAccount(env.GSC_SA_JSON));
      const byHost = new Map<string, string>();
      for (const site of await gscListSites(token)) {
        const h = gscHost(site);
        const cur = byHost.get(h);
        if (!cur || site.startsWith('sc-domain:')) byHost.set(h, site);
      }
      gsc.sites = byHost.size;
      const parts = await pool([...byHost], 5, async ([host, site]) => {
        try {
          return { host, site, rows: await gscDaily(token, site, startDate, endDate) };
        } catch (e) {
          gsc.errors.push(`${host}: ${errText(e)}`);
          return { host, site, rows: [] };
        }
      });
      for (const p of parts) {
        prop(p.host).gsc = p.site;
        for (const r of p.rows) gscRows.push({ site: p.host, ...r });
      }
      gsc.rows = gscRows.length;
    } catch (e) {
      gsc.errors.push(errText(e));
    }
  }

  const bing: Part = { sites: 0, rows: 0, errors: [] };
  const bingRows: JsonRow[] = [];
  if (!env.BING_API_KEY) bing.errors.push('BING_API_KEY not set');
  else {
    try {
      const sites = await bingListSites(env.BING_API_KEY);
      bing.sites = sites.length;
      const parts = await pool(sites, 3, async (s) => {
        try {
          return { s, rows: await bingDaily(env.BING_API_KEY!, s.url, startDate) };
        } catch (e) {
          bing.errors.push(`${s.host}: ${errText(e)}`);
          return { s, rows: [] };
        }
      });
      for (const { s, rows } of parts) {
        prop(s.host).bing = s.url;
        for (const r of rows) bingRows.push({ site: s.host, ...r });
      }
      bing.rows = bingRows.length;
    } catch (e) {
      bing.errors.push(errText(e));
    }
  }

  const ranAt = now.toISOString();
  await env.DB.batch([
    env.DB
      .prepare(
        `INSERT INTO properties (host, gsc_site, bing_site, seen_at)
         SELECT json_extract(value,'$.host'), json_extract(value,'$.gsc'), json_extract(value,'$.bing'), ?1
         FROM json_each(?2) WHERE true
         ON CONFLICT(host) DO UPDATE SET gsc_site = excluded.gsc_site, bing_site = excluded.bing_site, seen_at = excluded.seen_at`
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
