import { describe, it, expect } from 'vitest';
import { buildReport, sumPeriod, topQueries, striking } from '../src/report.ts';
import type { DbRow } from '../src/report.ts';
import type { QueryRow } from '../src/gsc.ts';
import { delta, isoAdd, ptDate, pathOf } from '../src/util.ts';

const END = '2026-12-08';
const row = (site: string, date: string, source: 'gsc' | 'bing', clicks: number, impressions: number, position: number): DbRow => ({
  site,
  date,
  source,
  clicks,
  impressions,
  position_sum: position * impressions,
});

// a.co.uk: 28 дней по 10 показов/1 клику; b.com: данные только в последние 3 дня; c.com: только Bing
const rows: DbRow[] = [];
for (let i = 0; i < 28; i++) {
  const d = isoAdd(END, -i);
  rows.push(row('a.co.uk', d, 'gsc', 1, 10, 15));
  if (i < 3) rows.push(row('b.com', d, 'gsc', 0, 30, 9));
  rows.push(row('c.com', isoAdd('2026-12-09', -i), 'bing', 2, 40, 0));
}
for (let i = 0; i < 28; i++) rows.push(row('a.co.uk', isoAdd(END, -28 - i), 'gsc', 1, 5, 20));
rows.push(row('b.com', isoAdd(END, -30), 'bing', 5, 100, 0)); // старые данные Bing по b.com вне периода

const props = [
  { host: 'a.co.uk', gsc_site: 'sc-domain:a.co.uk', gsc_sa: 'one@test.iam.gserviceaccount.com', bing_site: null, bing_key: null },
  { host: 'b.com', gsc_site: 'https://b.com/', gsc_sa: 'two@test.iam.gserviceaccount.com', bing_site: 'https://b.com/', bing_key: 2 },
  { host: 'c.com', gsc_site: null, gsc_sa: null, bing_site: 'https://c.com/', bing_key: 1 },
];

describe('buildReport', () => {
  const r = buildReport(28, 'clicks', 'desc', props, rows, null);

  it('окно каждого источника заканчивается на его последней дате', () => {
    expect(r.totals.gsc?.end).toBe(END);
    expect(r.totals.bing?.end).toBe('2026-12-09');
  });

  it('суммы за период и предыдущий', () => {
    const a = r.sites.find((s) => s.host === 'a.co.uk')!;
    expect(a.gsc!.cur.clicks).toBe(28);
    expect(a.gsc!.cur.impressions).toBe(280);
    expect(a.gsc!.cur.position).toBeCloseTo(15);
    expect(a.gsc!.prev.impressions).toBe(140);
    expect(a.gsc!.cur.ctr).toBeCloseTo(10);
  });

  it('сайту без GSC — null, без Bing — null', () => {
    expect(r.sites.find((s) => s.host === 'c.com')!.gsc).toBeNull();
    expect(r.sites.find((s) => s.host === 'a.co.uk')!.bing).toBeNull();
  });

  it('старые строки Bing вне окна не попадают в период', () => {
    expect(r.sites.find((s) => s.host === 'b.com')!.bing!.cur.impressions).toBe(0);
    expect(r.sites.find((s) => s.host === 'b.com')!.bing!.end).toBe('2026-12-09');
  });

  it('серия всегда длиной в период, пропущенные дни = 0', () => {
    const b = r.sites.find((s) => s.host === 'b.com')!;
    expect(b.gsc!.series).toHaveLength(28);
    expect(b.gsc!.series[0].impressions).toBe(0);
    expect(b.gsc!.series[27].impressions).toBe(30);
  });

  it('сортировка по кликам desc, без GSC — в конце', () => {
    expect(r.sites.map((s) => s.host)).toEqual(['a.co.uk', 'b.com', 'c.com']);
    expect(buildReport(28, 'impressions', 'desc', props, rows, null).sites[0].host).toBe('a.co.uk');
    expect(buildReport(28, 'impressions', 'asc', props, rows, null).sites.map((s) => s.host)).toEqual(['b.com', 'a.co.uk', 'c.com']);
    expect(buildReport(28, 'host', 'asc', props, rows, null).sites.map((s) => s.host)).toEqual(['a.co.uk', 'b.com', 'c.com']);
  });

  it('итоги портфеля = сумма сайтов', () => {
    expect(r.totals.gsc!.cur.clicks).toBe(28);
    expect(r.totals.gsc!.cur.impressions).toBe(370);
    expect(r.totals.gsc!.series).toHaveLength(28);
    expect(r.totals.bing!.cur.clicks).toBe(56);
  });
});

describe('sumPeriod / delta', () => {
  it('пустой период', () => {
    const p = sumPeriod([]);
    expect(p.position).toBeNull();
    expect(p.ctr).toBe(0);
  });
  it('дельты', () => {
    expect(delta(10, 5)).toMatchObject({ pct: 100, dir: 'up', text: '+100%' });
    expect(delta(5, 10)).toMatchObject({ dir: 'down', text: '−50%' });
    expect(delta(0, 0)).toMatchObject({ dir: 'none', text: '' }); // 0 против 0 — чипа нет
    expect(delta(3, 0)).toMatchObject({ dir: 'none', text: '' }); // нет базы — чипа нет
    expect(delta(10, 10).text).toBe('0%');
  });
  it('даты', () => {
    expect(isoAdd('2026-12-08', -27)).toBe('2026-11-11');
    expect(ptDate(new Date('2026-12-11T03:00:00Z'))).toBe('2026-12-10');
    expect(pathOf('https://a.co.uk/bonus/?x=1')).toBe('/bonus?x=1');
    expect(pathOf('https://a.co.uk/')).toBe('/');
  });
});

describe('запросы', () => {
  const q: QueryRow[] = [
    { query: 'rolletto bonus', page: 'https://a/bonus/', clicks: 0, impressions: 31, position_sum: 31 * 10.6 },
    { query: 'rolletto bonus', page: 'https://a/', clicks: 2, impressions: 10, position_sum: 10 * 4 },
    { query: 'rolletto casino', page: 'https://a/', clicks: 1, impressions: 100, position_sum: 100 * 2 },
    { query: 'noise', page: 'https://a/x/', clicks: 0, impressions: 1, position_sum: 7 },
    { query: 'deep', page: 'https://a/y/', clicks: 0, impressions: 50, position_sum: 50 * 25 },
  ];
  it('topQueries схлопывает по запросу и взвешивает позицию', () => {
    const t = topQueries(q);
    expect(t.map((x) => x.query)).toEqual(['rolletto casino', 'deep', 'rolletto bonus', 'noise']);
    const rb = t[2];
    expect(rb.impressions).toBe(41);
    expect(rb.clicks).toBe(2);
    expect(rb.position).toBeCloseTo((31 * 10.6 + 40) / 41);
  });
  it('striking: позиции 4–20, ≥3 показов, отсортировано по показам', () => {
    const s = striking(q);
    expect(s.map((x) => `${x.query}:${x.page}`)).toEqual(['rolletto bonus:https://a/bonus/', 'rolletto bonus:https://a/']);
  });
});
