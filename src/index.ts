import type { Env } from './env.ts';
import { collect } from './collect.ts';
import { buildReport, topQueries, striking, type SortKey, type DbRow, type PropRow, type RunRow, type Source, type QueryAgg } from './report.ts';
import { dashboardPage, siteDetail, setupPage } from './render.ts';
import { gscAccessToken, parseServiceAccounts, gscQueries } from './gsc.ts';
import { authRoutes, hasSession, sameOrigin } from './auth.ts';
import { html, isoAdd, errText } from './util.ts';

const SORT_KEYS: SortKey[] = ['host', 'clicks', 'impressions', 'ctr', 'position', 'bing_clicks', 'bing_impressions'];
const PERIODS = [7, 28, 90];

const ends = async (db: D1Database): Promise<Partial<Record<Source, string>>> => {
  const r = await db.prepare('SELECT source, MAX(date) AS end FROM daily GROUP BY source').all<{ source: Source; end: string }>();
  return Object.fromEntries(r.results.map((x) => [x.source, x.end]));
};

/** Страницы панели. Вызывается только для авторизованного запроса своего origin. */
async function app(req: Request, env: Env, url: URL): Promise<Response> {
    const p = url.searchParams;
    const days = PERIODS.includes(Number(p.get('days'))) ? (Number(p.get('days')) as 7 | 28 | 90) : 28;
    const sort = SORT_KEYS.includes(p.get('sort') as SortKey) ? (p.get('sort') as SortKey) : 'clicks';
    const dir = p.get('dir') === 'asc' ? 'asc' : 'desc';

    if (url.pathname === '/refresh') {
      if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      await collect(env);
      return Response.redirect(`${url.origin}/`, 303);
    }

    if (url.pathname === '/') {
      const [e, props, run] = await Promise.all([
        ends(env.DB),
        env.DB.prepare('SELECT host, gsc_site, gsc_sa, bing_site, bing_key FROM properties').all<PropRow>(),
        env.DB.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').first<RunRow>(),
      ]);
      const last = e.gsc && e.bing ? (e.gsc < e.bing ? e.gsc : e.bing) : e.gsc ?? e.bing;
      if (!last) return html(dashboardPage(buildReport(days, sort, dir, props.results, [], run)));
      const rows = await env.DB.prepare('SELECT site, date, source, clicks, impressions, position_sum FROM daily WHERE date >= ?')
        .bind(isoAdd(last, -(2 * days - 1)))
        .all<DbRow>();
      return html(dashboardPage(buildReport(days, sort, dir, props.results, rows.results, run)));
    }

    if (url.pathname.startsWith('/site/')) {
      const host = decodeURIComponent(url.pathname.slice('/site/'.length));
      const [e, props] = await Promise.all([ends(env.DB), env.DB.prepare('SELECT host, gsc_site, gsc_sa, bing_site FROM properties WHERE host = ?').bind(host).all<PropRow>()]);
      const prop = props.results[0] ?? { host, gsc_site: null, gsc_sa: null, bing_site: null };
      let view = null;
      if (e.gsc) {
        const rows = await env.DB.prepare('SELECT site, date, source, clicks, impressions, position_sum FROM daily WHERE source = ? AND site = ? AND date >= ?')
          .bind('gsc', host, isoAdd(e.gsc, -(2 * days - 1)))
          .all<DbRow>();
        view = buildReport(days, 'clicks', 'desc', [prop], rows.results, null).sites[0]?.gsc ?? null;
      }
      let strikingRows: QueryAgg[] = [];
      let top: QueryAgg[] = [];
      let error: string | null = null;
      if (view && prop.gsc_site) {
        try {
          const sa = parseServiceAccounts(env.GSC_SA_JSON ?? '').find((x) => x.client_email === prop.gsc_sa);
          if (!sa) throw new Error(`service account ${prop.gsc_sa ?? ''} нет в GSC_SA_JSON`);
          const token = await gscAccessToken(sa);
          const q = await gscQueries(token, prop.gsc_site, isoAdd(view.end, -(days - 1)), view.end);
          strikingRows = striking(q);
          top = topQueries(q);
        } catch (err) {
          error = errText(err);
        }
      }
      return html(siteDetail(host, prop.gsc_site, view, strikingRows, top, error));
    }

    return env.ASSETS.fetch(req);
}

export default {
  async scheduled(_ctrl: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(collect(env));
  },

  async fetch(req: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    // без секрета входа панель закрыта целиком — не может остаться случайно открытой
    if (!env.AUTH_SECRET) return html(setupPage(), 503);
    if (!sameOrigin(req, url)) return new Response('Forbidden', { status: 403 });
    if (url.pathname === '/login' || url.pathname === '/logout') return authRoutes(req, env);
    if (!(await hasSession(req.headers.get('Cookie'), env.AUTH_SECRET))) {
      return Response.redirect(`${url.origin}/login?next=${encodeURIComponent(url.pathname + url.search)}`, 303);
    }
    return app(req, env, url);
  },
};
