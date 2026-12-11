// Превью панели на синтетических данных (числа — из отчёта 02.12.2026), без Cloudflare и API.
// Запуск: npm run preview → /tmp/gsc-panel-preview/{index,detail,login,login-error}.html
import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { buildReport, striking, topQueries } from '../src/report.ts';
import { dashboardPage, siteDetail, loginPage } from '../src/render.ts';
import type { DbRow, PropRow, RunRow } from '../src/report.ts';
import type { QueryRow } from '../src/gsc.ts';
import { isoAdd } from '../src/util.ts';

/** Логотип лежит рядом с html-файлом превью, а не в /public. */
const local = (page: string) => page.replaceAll('src="/logo.png"', 'src="logo.png"');
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

const END = '2026-12-08';
const BING_END = '2026-12-09';
// host, клики/28д, показы/28д, позиция, дней с данными
const sites: [string, number, number, number, number][] = [
  ['rollettocasinoreview.co.uk', 13, 821, 17.8, 12],
  ['magicwincasinoguideuk.co.uk', 4, 131, 14.1, 10],
  ['rollettoplay.co.uk', 2, 86, 14.0, 10],
  ['donbetcasinoreview.co.uk', 4, 73, 19.6, 9],
  ['magicwincasino.win', 0, 79, 15.5, 9],
  ['winnitarecensioni.com', 1, 42, 13.9, 8],
  ['winnitacasino-app.com', 0, 40, 9.6, 8],
  ['gioca7app.com', 0, 17, 7.9, 7],
  ['gioca7bonus.com', 0, 15, 10.3, 7],
  ['winsparkrecensioni.com', 0, 6, 12.5, 3],
  ['20betrecensioni.com', 0, 4, 18.1, 3],
  ['nvcasinorecensioni.com', 0, 3, 21.4, 3],
];

const rows: DbRow[] = [];
const props: PropRow[] = [];
for (const [host, clicks, impr, pos, days] of sites) {
  props.push({ host, gsc_site: `sc-domain:${host}`, gsc_sa: null, bing_site: host === 'nvcasinorecensioni.com' ? null : `https://${host}/`, bing_key: null });
  // рост показов как в отчёте: 110 → 233 → 288 → 500 по сети за 4 дня, дальше шум
  const w = Array.from({ length: days }, (_, i) => 0.3 + (i / (days - 1)) * 1.6 + rnd() * 0.5);
  const sumW = w.reduce((a, b) => a + b, 0);
  let cLeft = clicks;
  for (let i = 0; i < days; i++) {
    const date = isoAdd(END, -(days - 1 - i));
    const im = Math.max(0, Math.round((impr * w[i]) / sumW));
    const cl = i === days - 1 ? cLeft : Math.min(cLeft, Math.round(clicks * (w[i] / sumW) * rnd() * 1.6));
    cLeft -= cl;
    rows.push({ site: host, date, source: 'gsc', clicks: cl, impressions: im, position_sum: im * (pos + (rnd() - 0.5) * 3) });
  }
  // предыдущий период — только у старых сайтов, чтобы были не только «new»
  if (host === 'rollettocasinoreview.co.uk' || host === 'magicwincasinoguideuk.co.uk') {
    for (let i = 0; i < 28; i++) rows.push({ site: host, date: isoAdd(END, -28 - i), source: 'gsc', clicks: Math.round(rnd() * 0.6), impressions: 20 + Math.round(rnd() * 30), position_sum: 25 * 19 });
  }
  if (host === 'rollettocasinoreview.co.uk' || host === 'magicwincasino.win' || host === 'winnitarecensioni.com') {
    for (let i = 0; i < 28; i++) rows.push({ site: host, date: isoAdd(BING_END, -i), source: 'bing', clicks: rnd() < 0.3 ? 1 : 0, impressions: Math.round(rnd() * 14), position_sum: 0 });
  }
}
// legacy-сайт только в Bing — чтобы видеть бейдж «нет в GSC»
props.push({ host: 'ringospin-casino.it', gsc_site: null, gsc_sa: null, bing_site: 'https://ringospin-casino.it/', bing_key: null });
for (let i = 0; i < 28; i++) rows.push({ site: 'ringospin-casino.it', date: isoAdd(BING_END, -i), source: 'bing', clicks: 2, impressions: 30 + Math.round(rnd() * 20), position_sum: 0 });

const run: RunRow = { ran_at: '2026-12-11T14:02:11Z', gsc_sites: 13, gsc_rows: 412, gsc_errors: null, bing_sites: 13, bing_rows: 112, bing_errors: null, duration_ms: 6400 };

const q: QueryRow[] = [
  ['rolletto bonus code', '/', 0, 41, 20.1],
  ['rolletto casino review', '/', 2, 35, 17.5],
  ['rolletto bonus', 'https://rollettocasinoreview.co.uk/bonus/', 0, 31, 10.6],
  ['rolletto casino no deposit bonus', 'https://rollettocasinoreview.co.uk/no-deposit-bonus/', 0, 29, 9.4],
  ['rolletto no deposit bonus', 'https://rollettocasinoreview.co.uk/no-deposit-bonus/', 1, 27, 9.4],
  ['rolletto casino bonus', 'https://rollettocasinoreview.co.uk/bonus/', 0, 15, 8.6],
  ['rolletto casino', '/', 3, 60, 2.1],
  ['rolletto', 'https://rollettocasinoreview.co.uk/', 5, 118, 1.4],
  ['rolletto withdrawal', 'https://rollettocasinoreview.co.uk/withdrawal/', 0, 22, 23.3],
  ['rolletto app', 'https://rollettocasinoreview.co.uk/app/', 0, 19, 5.2],
].map(([query, page, clicks, impressions, position]) => ({ query: query as string, page: page as string, clicks: clicks as number, impressions: impressions as number, position_sum: (impressions as number) * (position as number) }));

const report = buildReport(28, 'clicks', 'desc', props, rows, run);
const page = local(dashboardPage(report));
const first = report.sites[0];
const detail = siteDetail(first.host, first.gsc_site, first.gsc, striking(q), topQueries(q), null);
const COLS = 8;
const marker = `data-host="${first.host}"`;
const at = page.indexOf(marker);
const trEnd = page.indexOf('</tr>', at);
const detailPage = page.slice(0, at) + 'open ' + page.slice(at, trEnd) + `</tr><tr class="detail-row"><td colspan="${COLS}"><div class="detail">${detail}</div></td></tr>` + page.slice(trEnd + 5);

const dir = '/tmp/gsc-panel-preview';
mkdirSync(dir, { recursive: true });
copyFileSync('public/logo.png', `${dir}/logo.png`);
writeFileSync(`${dir}/index.html`, page);
writeFileSync(`${dir}/detail.html`, detailPage);
writeFileSync(`${dir}/login.html`, local(loginPage(null, '/')));
writeFileSync(`${dir}/login-error.html`, local(loginPage('Неверный ключ.', '/')));
console.log('ok', `${dir}/index.html`, page.length, 'bytes;', `${dir}/detail.html`, `${dir}/login.html`);
