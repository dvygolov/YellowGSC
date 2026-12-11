import { isoAdd } from './util.ts';
import type { QueryRow } from './gsc.ts';

export type Source = 'gsc' | 'bing';

export interface DbRow {
  site: string;
  date: string;
  source: Source;
  clicks: number;
  impressions: number;
  position_sum: number;
}

export interface PropRow {
  host: string;
  gsc_site: string | null;
  gsc_sa: string | null;
  bing_site: string | null;
  bing_key: number | null;
}

export interface RunRow {
  ran_at: string;
  gsc_sites: number;
  gsc_rows: number;
  gsc_errors: string | null;
  bing_sites: number;
  bing_rows: number;
  bing_errors: string | null;
  duration_ms: number;
}

export interface Period {
  clicks: number;
  impressions: number;
  position_sum: number;
  position: number | null;
  ctr: number;
}

export interface SeriesPoint {
  date: string;
  clicks: number;
  impressions: number;
}

export interface SourceView {
  end: string;
  cur: Period;
  prev: Period;
  series: SeriesPoint[];
}

export interface SiteView {
  host: string;
  gsc_site: string | null;
  bing_site: string | null;
  gsc: SourceView | null;
  bing: SourceView | null;
}

export type SortKey = 'host' | 'clicks' | 'impressions' | 'ctr' | 'position' | 'bing_clicks' | 'bing_impressions';

export interface Report {
  days: number;
  sort: SortKey;
  dir: 'asc' | 'desc';
  sites: SiteView[];
  totals: { gsc: SourceView | null; bing: SourceView | null };
  run: RunRow | null;
}

export function sumPeriod(rows: { clicks: number; impressions: number; position_sum: number }[]): Period {
  let clicks = 0;
  let impressions = 0;
  let position_sum = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    position_sum += r.position_sum;
  }
  return { clicks, impressions, position_sum, position: impressions ? position_sum / impressions : null, ctr: impressions ? (clicks / impressions) * 100 : 0 };
}

/** Период для источника заканчивается на последней дате, где у этого источника есть данные (лаг у GSC и Bing разный). */
export function buildReport(days: number, sort: SortKey, dir: 'asc' | 'desc', props: PropRow[], rows: DbRow[], run: RunRow | null): Report {
  const bySource = new Map<Source, Map<string, DbRow[]>>();
  const ends: Partial<Record<Source, string>> = {};
  for (const r of rows) {
    let m = bySource.get(r.source);
    if (!m) bySource.set(r.source, (m = new Map()));
    const arr = m.get(r.site) ?? [];
    arr.push(r);
    m.set(r.site, arr);
    const e = ends[r.source];
    if (!e || r.date > e) ends[r.source] = r.date;
  }

  const view = (source: Source, siteRows: DbRow[] | undefined): SourceView | null => {
    const end = ends[source];
    if (!end || !siteRows?.length) return null;
    const curStart = isoAdd(end, -(days - 1));
    const prevEnd = isoAdd(end, -days);
    const prevStart = isoAdd(prevEnd, -(days - 1));
    const all = siteRows ?? [];
    const byDate = new Map(all.map((r) => [r.date, r] as const));
    const series: SeriesPoint[] = [];
    for (let i = 0; i < days; i++) {
      const date = isoAdd(curStart, i);
      const r = byDate.get(date);
      series.push({ date, clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0 });
    }
    return {
      end,
      cur: sumPeriod(all.filter((r) => r.date >= curStart)),
      prev: sumPeriod(all.filter((r) => r.date >= prevStart && r.date <= prevEnd)),
      series,
    };
  };

  const hosts = new Set<string>(props.map((p) => p.host));
  for (const m of bySource.values()) for (const h of m.keys()) hosts.add(h);
  const propByHost = new Map(props.map((p) => [p.host, p] as const));
  const sites: SiteView[] = [...hosts].map((host) => ({
    host,
    gsc_site: propByHost.get(host)?.gsc_site ?? null,
    bing_site: propByHost.get(host)?.bing_site ?? null,
    gsc: view('gsc', bySource.get('gsc')?.get(host)),
    bing: view('bing', bySource.get('bing')?.get(host)),
  }));

  const total = (source: Source): SourceView | null => {
    const views = sites.map((s) => s[source]).filter((v): v is SourceView => v !== null);
    const end = ends[source];
    if (!end || !views.length) return null;
    const series = views[0].series.map((pt, i) => ({
      date: pt.date,
      clicks: views.reduce((a, v) => a + v.series[i].clicks, 0),
      impressions: views.reduce((a, v) => a + v.series[i].impressions, 0),
    }));
    return { end, cur: sumPeriod(views.map((v) => v.cur)), prev: sumPeriod(views.map((v) => v.prev)), series };
  };

  sites.sort((a, b) => {
    const key = (s: SiteView): number | string | null => {
      const g = s.gsc?.cur;
      const b = s.bing?.cur;
      switch (sort) {
        case 'host':
          return s.host;
        case 'clicks':
          return g ? g.clicks : null;
        case 'impressions':
          return g ? g.impressions : null;
        case 'ctr':
          return g && g.impressions ? g.ctr : null;
        case 'position':
          return g?.position ?? null;
        case 'bing_clicks':
          return b ? b.clicks : null;
        case 'bing_impressions':
          return b ? b.impressions : null;
      }
    };
    const ka = key(a);
    const kb = key(b);
    if (ka === null && kb === null) return a.host.localeCompare(b.host);
    if (ka === null) return 1;
    if (kb === null) return -1;
    if (typeof ka === 'string' && typeof kb === 'string') return dir === 'asc' ? ka.localeCompare(kb) : kb.localeCompare(ka);
    const na = ka as number;
    const nb = kb as number;
    if (na !== nb) return dir === 'asc' ? na - nb : nb - na;
    // tiebreak: показы, потом клики, потом имя
    const ia = a.gsc?.cur.impressions ?? -1;
    const ib = b.gsc?.cur.impressions ?? -1;
    if (ia !== ib) return ib - ia;
    const ca = a.gsc?.cur.clicks ?? -1;
    const cb = b.gsc?.cur.clicks ?? -1;
    if (ca !== cb) return cb - ca;
    return a.host.localeCompare(b.host);
  });

  return { days, sort, dir, sites, totals: { gsc: total('gsc'), bing: total('bing') }, run };
}

export interface QueryAgg {
  query: string;
  page: string | null;
  clicks: number;
  impressions: number;
  position: number;
}

export function topQueries(rows: QueryRow[], limit = 10): QueryAgg[] {
  const m = new Map<string, QueryAgg>();
  for (const r of rows) {
    const a = m.get(r.query) ?? { query: r.query, page: null, clicks: 0, impressions: 0, position: 0 };
    let ps = a.position * a.impressions;
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    ps += r.position_sum;
    a.position = a.impressions ? ps / a.impressions : 0;
    m.set(r.query, a);
  }
  return [...m.values()].sort((x, y) => y.impressions - x.impressions).slice(0, limit);
}

/** Запросы на позициях 4–20 с реальными показами — ближайшие кандидаты на первую страницу. */
export function striking(rows: QueryRow[], limit = 15, minImpressions = 3): QueryAgg[] {
  return rows
    .map((r) => ({ query: r.query, page: r.page, clicks: r.clicks, impressions: r.impressions, position: r.impressions ? r.position_sum / r.impressions : 0 }))
    .filter((r) => r.position >= 4 && r.position <= 20 && r.impressions >= minImpressions)
    .sort((x, y) => y.impressions - x.impressions)
    .slice(0, limit);
}
