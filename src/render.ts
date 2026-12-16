import { esc, fmtInt, fmtDec, delta, fmtDay, pathOf } from './util.ts';
import { CSS } from './style.ts';
import type { Report, SiteView, SourceView, SortKey, QueryAgg } from './report.ts';

const url = (days: number, sort: SortKey, dir: 'asc' | 'desc'): string => `/?days=${days}&amp;sort=${sort}&amp;dir=${dir}`;

/** Общая <head>: у панели и у формы входа одни шрифты и стили. */
const head = (title: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><link rel="icon" href="/logo.png">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
<style>${CSS}</style></head>`;

/** Спарклайн: показы (голубая линия + заливка) и клики (жёлтая), каждая на своей шкале. */
export function sparkline(series: { clicks: number; impressions: number }[], w = 150, h = 30): string {
  const n = series.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * w : w / 2);
  const line = (vals: number[]): string => {
    const max = Math.max(1, ...vals);
    return vals.map((v, i) => `${x(i).toFixed(1)},${(h - 2 - (v / max) * (h - 5)).toFixed(1)}`).join(' ');
  };
  const impr = series.map((p) => p.impressions);
  const clicks = series.map((p) => p.clicks);
  const pts = line(impr).split(' ');
  const area = `M0,${h} L${pts.join(' L')} L${w},${h} Z`;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="area" d="${area}"/><polyline class="impr" points="${line(impr)}"/><polyline class="clicks" points="${line(clicks)}"/></svg>`;
}

/** Большой график детализации: показы и клики каждый на своей шкале; ширина тянется на 100% (подписи — в HTML над ним). */
export function chart(series: { clicks: number; impressions: number }[]): string {
  const w = 600;
  const h = 96;
  const n = series.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * w : w / 2);
  const line = (vals: number[]): string => {
    const max = Math.max(1, ...vals);
    return vals.map((v, i) => `${x(i).toFixed(1)},${(h - 3 - (v / max) * (h - 10)).toFixed(1)}`).join(' ');
  };  const impr = series.map((p) => p.impressions);
  const pts = line(impr).split(' ');
  const area = `M0,${h} L${pts.join(' L')} L${w},${h} Z`;
  const grid = [0.25, 0.5, 0.75].map((f) => `<line class="gridline" x1="0" x2="${w}" y1="${(h * f).toFixed(1)}" y2="${(h * f).toFixed(1)}"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${grid}<path class="impr" d="${area}" vector-effect="non-scaling-stroke"/><polyline class="clicks" points="${line(series.map((p) => p.clicks))}" vector-effect="non-scaling-stroke"/></svg>`;
}

const chip = (d: ReturnType<typeof delta>, invert = false): string => {
  if (d.dir === 'none') return ''; // сравнивать не с чем — чип не рисуем
  if (d.dir === 'flat') return `<span class="chip flat">${esc(d.text)}</span>`;
  const good = invert ? d.dir === 'down' : d.dir === 'up';
  return `<span class="chip ${good ? 'up' : 'down'}">${esc(d.text)}</span>`;
};

const posChip = (cur: number | null, prev: number | null): string => {
  if (cur === null || prev === null) return '';
  const diff = cur - prev;
  if (Math.abs(diff) < 0.05) return `<span class="chip flat">0</span>`;
  const good = diff < 0;
  return `<span class="chip ${good ? 'up' : 'down'}">${good ? '−' : '+'}${fmtDec(Math.abs(diff))}</span>`;
};

function cell(view: SourceView | null, kind: 'clicks' | 'impressions' | 'ctr' | 'position'): string {
  if (!view) return `<td class="r metric"><div class="v" style="color:var(--muted)">—</div></td>`;
  const { cur, prev } = view;
  switch (kind) {
    case 'clicks':
      return `<td class="r metric"><div class="v">${fmtInt(cur.clicks)}</div><div class="d">${chip(delta(cur.clicks, prev.clicks))}</div></td>`;
    case 'impressions':
      return `<td class="r metric"><div class="v">${fmtInt(cur.impressions)}</div><div class="d">${chip(delta(cur.impressions, prev.impressions))}</div></td>`;
    case 'ctr':
      return `<td class="r metric"><div class="v">${fmtDec(cur.ctr)}%</div><div class="d">${chip(delta(cur.ctr, prev.ctr))}</div></td>`;
    case 'position':
      return `<td class="r metric"><div class="v">${cur.position === null ? '—' : fmtDec(cur.position)}</div><div class="d">${posChip(cur.position, prev.position)}</div></td>`;
  }
}

const sortLink = (r: Report, key: SortKey, label: string, right = true, sep = false): string => {
  const on = r.sort === key;
  const dir: 'asc' | 'desc' = on ? (r.dir === 'asc' ? 'desc' : 'asc') : key === 'host' || key === 'position' ? 'asc' : 'desc';
  return `<th class="${right ? 'r' : ''}${sep ? ' sep' : ''}"><a class="${on ? 'on' : ''}" href="${url(r.days, key, dir)}">${label}${on ? (r.dir === 'asc' ? ' ↑' : ' ↓') : ''}</a></th>`;
};

function kpi(cls: string, label: string, value: string, chipHtml: string, sub: string, series: { clicks: number; impressions: number }[] | null): string {
  return `<div class="kpi ${cls}"><div class="kpi-label"><i></i>${label}</div><div class="kpi-value"><span class="v">${value}</span>${chipHtml}</div><div class="kpi-sub">${sub}</div>${series ? sparkline(series, 120, 30) : ''}</div>`;
}

function siteRow(r: Report, s: SiteView): string {
  const miss: string[] = [];
  if (!s.gsc) miss.push(`<i title="${s.gsc_site ? 'No GSC data for the period' : 'Not in Search Console'}">g</i>`);
  if (!s.bing) miss.push(`<i title="${s.bing_site ? 'No Bing data for the period' : 'Not verified in Bing'}">b</i>`);
  return `<tr class="site" data-host="${esc(s.host)}" tabindex="0">
    <td><div class="host"><span class="caret">›</span><span class="name">${esc(s.host)}</span><span class="miss">${miss.join('')}</span></div></td>
    <td>${s.gsc ? sparkline(s.gsc.series) : '<span style="color:var(--muted)">—</span>'}</td>
    ${cell(s.gsc, 'clicks')}${cell(s.gsc, 'impressions')}${cell(s.gsc, 'ctr')}${cell(s.gsc, 'position')}
    <td class="sep r metric">${s.bing ? `<div class="v">${fmtInt(s.bing.cur.clicks)}</div><div class="d">${chip(delta(s.bing.cur.clicks, s.bing.prev.clicks))}</div>` : '<div class="v" style="color:var(--muted)">—</div>'}</td>
    <td class="r metric">${s.bing ? `<div class="v">${fmtInt(s.bing.cur.impressions)}</div><div class="d">${chip(delta(s.bing.cur.impressions, s.bing.prev.impressions))}</div>` : '<div class="v" style="color:var(--muted)">—</div>'}</td>
  </tr>`;
}

function status(r: Report): string {
  const parts: string[] = [];
  parts.push(r.totals.gsc ? `GSC: data through <b>${fmtDay(r.totals.gsc.end)}</b>` : `<span class="warn">GSC: no data</span>`);
  parts.push(r.totals.bing ? `Bing: data through <b>${fmtDay(r.totals.bing.end)}</b>` : `<span class="warn">Bing: no data</span>`);
  parts.push(`<b>${r.sites.length}</b> sites`);
  if (r.run) {
    const t = new Date(r.run.ran_at);
    const hhmm = t.toISOString().slice(11, 16);
    const day = fmtDay(t.toISOString().slice(0, 10));
    parts.push(`collected ${day} ${hhmm} UTC · ${(r.run.duration_ms / 1000).toFixed(1)} s`);
    const gErr = r.run.gsc_errors ? r.run.gsc_errors.split('\n').length : 0;
    const bErr = r.run.bing_errors ? r.run.bing_errors.split('\n').length : 0;
    parts.push(gErr ? `<span class="warn" title="${esc(r.run.gsc_errors)}">GSC ${r.run.gsc_sites - gErr}/${r.run.gsc_sites}</span>` : `<span class="ok">GSC ${r.run.gsc_sites}/${r.run.gsc_sites}</span>`);
    parts.push(bErr ? `<span class="warn" title="${esc(r.run.bing_errors)}">Bing ${Math.max(0, r.run.bing_sites - bErr)}/${r.run.bing_sites}</span>` : `<span class="ok">Bing ${r.run.bing_sites}/${r.run.bing_sites}</span>`);
  } else parts.push(`<span class="warn">nothing collected yet — hit Refresh</span>`);
  return parts.join('<span style="opacity:.4"> · </span>');
}

export function dashboardPage(r: Report): string {
  const g = r.totals.gsc;
  const b = r.totals.bing;
  const kpis = [
    kpi('c-yellow', 'GSC · clicks', g ? fmtInt(g.cur.clicks) : '—', g ? chip(delta(g.cur.clicks, g.prev.clicks)) : '', g ? `prev. period: ${fmtInt(g.prev.clicks)}` : '', g?.series ?? null),
    kpi('c-cyan', 'GSC · impressions', g ? fmtInt(g.cur.impressions) : '—', g ? chip(delta(g.cur.impressions, g.prev.impressions)) : '', g ? `prev. period: ${fmtInt(g.prev.impressions)}` : '', g?.series ?? null),
    kpi('c-green', 'GSC · CTR', g ? fmtDec(g.cur.ctr) + '%' : '—', g ? chip(delta(g.cur.ctr, g.prev.ctr)) : '', g && g.cur.position !== null ? `avg. position ${fmtDec(g.cur.position)}` : '', null),
    kpi('c-blue', 'Bing · impressions', b ? fmtInt(b.cur.impressions) : '—', b ? chip(delta(b.cur.impressions, b.prev.impressions)) : '', b ? `clicks: ${fmtInt(b.cur.clicks)}` : '', b?.series ?? null),
  ].join('');
  const seg = [7, 28, 90].map((d) => `<a class="${d === r.days ? 'on' : ''}" href="${url(d, r.sort, r.dir)}">${d} days</a>`).join('');
  const rows = r.sites.map((s) => siteRow(r, s)).join('');
  return `${head('YellowGSC · dashboard')}<body>
<canvas id="rain"></canvas><div class="grid-overlay"></div><div class="blob b1"></div><div class="blob b2"></div>
<svg width="0" height="0" style="position:absolute"><defs>
<linearGradient id="sgImpr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03a9f4" stop-opacity=".35"/><stop offset="1" stop-color="#03a9f4" stop-opacity="0"/></linearGradient>
<linearGradient id="chImpr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03a9f4" stop-opacity=".45"/><stop offset="1" stop-color="#03a9f4" stop-opacity="0"/></linearGradient>
</defs></svg>
<header class="top">
  <div class="brand"><img src="/logo.png" alt="YellowGSC"><span class="wordmark">Yellow<b>GSC</b></span></div>
  <nav class="actions"><div class="seg">${seg}</div><form method="post" action="/refresh"><button class="btn" type="submit" title="Collect data now"><span>⟳ Refresh</span></button></form><form method="post" action="/logout"><button class="btn ghost" type="submit" title="Sign out"><span>⎋ Sign out</span></button></form></nav>
</header>
<main>
  <div class="status">${status(r)}<span class="cursor">█</span></div>
  <section class="kpis">${kpis}</section>
  <section class="card">
    <div class="card-head"><h2>Sites</h2>
      <input class="search" id="site-search" type="search" placeholder="search domain…" autocomplete="off" spellcheck="false" aria-label="Search domain">
      <div class="legend"><span><i style="background:#03a9f4"></i>impressions</span><span><i style="background:#ffe600"></i>clicks</span></div></div>
    <div class="tbl-wrap"><table class="sites">
      <thead>
        <tr><th rowspan="2">Site</th><th rowspan="2">Trend</th>
          <th class="src g" colspan="4"><span class="dot"></span>GSC</th>
          <th class="sep src b" colspan="2"><span class="dot"></span>Bing</th></tr>
        <tr>${sortLink(r, 'clicks', 'Clicks')}${sortLink(r, 'impressions', 'Impressions')}${sortLink(r, 'ctr', 'CTR')}${sortLink(r, 'position', 'Pos.')}
          ${sortLink(r, 'bing_clicks', 'Clicks', true, true)}${sortLink(r, 'bing_impressions', 'Impressions')}</tr>
      </thead>
      <tbody>${rows || `<tr><td colspan="8"><div class="empty">No data yet. <span class="green">Hit Refresh</span> — the first collection takes about a minute.</div></td></tr>`}${rows ? `<tr id="no-sites" style="display:none"><td colspan="8"><div class="empty">No sites match the search.</div></td></tr>` : ''}</tbody>
    </table></div>
  </section>
</main>
<footer>Made by <a href="https://yellowweb.top/donate" target="_blank" rel="noopener">Yellow Web</a></footer>
<script>${JS}</script></body></html>`;
}

/** Форма входа: одно поле — ключ; фон и шрифты те же, что у панели. */
export function loginPage(error: string | null, next: string): string {
  return `${head('Sign in · YellowGSC')}<body>
<canvas id="rain"></canvas><div class="grid-overlay"></div><div class="blob b1"></div><div class="blob b2"></div>
<main class="login">
  <form class="login-card" method="post" action="/login">
    <img src="/logo.png" alt="YellowGSC">
    <div class="wordmark login-title">Yellow<b>GSC</b></div>
    <div class="field"><label for="key">Access key</label>
      <input id="key" name="key" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="off" required autofocus></div>
    <input type="hidden" name="next" value="${esc(next)}">
    <button class="btn login-btn" type="submit"><span>Sign in →</span></button>
    ${error ? `<div class="login-err">${esc(error)}</div>` : ''}
  </form>
</main>
<script>${RAIN}</script></body></html>`;
}

/** Вместо всего, если секрет входа не задан: панель не может остаться случайно открытой. */
export function setupPage(): string {
  return `${head('YellowGSC · not configured')}<body>
<canvas id="rain"></canvas><div class="grid-overlay"></div>
<div class="setup"><b>Dashboard is locked: no sign-in secret is set.</b>
Run <code>npx wrangler secret put AUTH_SECRET</code> — the value you enter becomes the key for the sign-in form.</div>
<script>${RAIN}</script></body></html>`;
}

const qTable = (title: string, hint: string, rows: QueryAgg[], withPage: boolean): string => {
  const body = rows
    .map(
      (q) => `<tr><td class="q" title="${esc(q.query)}"><a href="https://www.google.com/search?q=${encodeURIComponent(q.query)}" target="_blank" rel="noopener">${esc(q.query)}</a></td>${
        withPage ? `<td class="p pg" title="${esc(q.page ?? '')}">${esc(q.page ? pathOf(q.page) : '')}</td>` : ''
      }<td class="r">${fmtInt(q.impressions)}</td><td class="r">${fmtInt(q.clicks)}</td><td class="r"><div class="pv">${fmtDec(q.position)}</div><i class="posbar" style="--x:${Math.round(Math.min(1, Math.max(0, (q.position - 1) / 29)) * 52)}px"></i></td></tr>`
    )
    .join('');
  return `<div class="mini${withPage ? ' with-page' : ''}"><h3>${title}</h3><div class="hint">${hint}</div><table><thead><tr><th class="q">Query</th>${withPage ? '<th class="pg">Page</th>' : ''}<th class="r i">Impressions</th><th class="r c">Clicks</th><th class="r ps">Pos.</th></tr></thead><tbody>${
    body || `<tr><td colspan="${withPage ? 5 : 4}" style="color:var(--muted)">empty</td></tr>`
  }</tbody></table></div>`;
};

export function siteDetail(host: string, gscSite: string | null, view: SourceView | null, strikingRows: QueryAgg[], top: QueryAgg[], error: string | null): string {
  if (!gscSite) return `<div class="err">“${esc(host)}” is not in Search Console — the service account has no access to this property.</div>`;
  if (!view) return `<div class="err">No GSC data for “${esc(host)}” in this period.</div>`;
  if (error) return `<div class="err">Search Console: ${esc(error)}</div>`;
  const maxImpr = Math.max(0, ...view.series.map((p) => p.impressions));
  return `<div class="chart-head"><span>clicks and impressions per day · ${fmtDay(view.series[0].date)} – ${fmtDay(view.end)}</span><span>peak daily impressions: ${fmtInt(maxImpr)}</span></div>
    ${chart(view.series)}
    <div class="dgrid">
      ${qTable('Striking distance', 'positions 4–20, ≥ 3 impressions — first-page candidates', strikingRows, true)}
      ${qTable('Top queries', 'by impressions, all positions', top, false)}
    </div>`;
}

const ROWS = `
const DAYS = new URLSearchParams(location.search).get('days') || '28';
const COLS = document.querySelector('tr.site')?.children.length || 8;
function toggle(tr){
  const open = tr.classList.toggle('open');
  let det = tr.nextElementSibling;
  if(!det || !det.classList.contains('detail-row')){
    det = document.createElement('tr'); det.className = 'detail-row';
    det.innerHTML = '<td colspan="'+COLS+'"><div class="detail"><div class="loading">loading<span class="cursor">█</span></div></div></td>';
    tr.after(det);
    fetch('/site/'+encodeURIComponent(tr.dataset.host)+'?days='+DAYS).then(r=>{
      if(r.redirected && new URL(r.url).pathname==='/login'){ location.href='/login?next='+encodeURIComponent(location.pathname+location.search); throw new Error('session expired — sign in again'); }
      if(!r.ok) throw new Error('HTTP '+r.status); return r.text(); })
      .then(html=>{ det.firstElementChild.firstElementChild.innerHTML = html; })
      .catch(e=>{ det.firstElementChild.firstElementChild.innerHTML = '<div class="err">Failed to load: '+e.message+'</div>'; });
  }
  det.style.display = open ? '' : 'none';
}
document.querySelectorAll('tr.site').forEach(tr=>{
  tr.addEventListener('click', ()=>toggle(tr));
  tr.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggle(tr); } });
});
`;
const SEARCH = `(function(){
  const inp = document.getElementById('site-search'); if(!inp) return;
  const rows = Array.from(document.querySelectorAll('tr.site'));
  const none = document.getElementById('no-sites');
  function apply(){
    const q = inp.value.trim().toLowerCase();
    let shown = 0;
    for(const tr of rows){
      const match = !q || (tr.dataset.host || '').toLowerCase().includes(q);
      tr.style.display = match ? '' : 'none';
      if(!match){ tr.classList.remove('open'); const det = tr.nextElementSibling; if(det && det.classList.contains('detail-row')) det.style.display = 'none'; }
      if(match) shown++;
    }
    if(none) none.style.display = shown ? 'none' : '';
  }
  inp.addEventListener('input', apply);
  inp.addEventListener('keydown', e=>{ if(e.key === 'Escape'){ inp.value = ''; apply(); } });
})();`;

/** Матричный дождь «01» — как на login-экране YellowTDS, только тише. */
export const RAIN = `(function(){
  const c = document.getElementById('rain'); if(!c) return;
  const ctx = c.getContext('2d'); const fs = 14; let drops = [];
  function resize(){ c.width = innerWidth; c.height = innerHeight; drops = Array.from({length: Math.ceil(c.width/fs)}, () => Math.random()*-100); }
  resize(); addEventListener('resize', resize);
  setInterval(()=>{
    ctx.fillStyle = 'rgba(11,21,39,0.06)'; ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle = '#0F0'; ctx.font = fs+'px monospace';
    for(let i=0;i<drops.length;i++){ ctx.fillText(Math.random()<.5?'0':'1', i*fs, drops[i]*fs); if(drops[i]*fs>c.height && Math.random()>.975) drops[i]=0; drops[i]++; }
  }, 45);
})();`;

export const JS = ROWS + '\n' + SEARCH + '\n' + RAIN;
