export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** HTML-ответ панельных страниц: не кэшируется и не встраивается в чужой iframe. */
export const html = (body: string, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', ...headers },
  });

const NF = new Intl.NumberFormat('en-US');
export const fmtInt = (n: number): string => NF.format(Math.round(n));
export const fmtDec = (x: number, d = 1): string => x.toFixed(d);

export interface Delta {
  pct: number | null;
  text: string;
  /** good = выросло то, что должно расти (клики, показы, CTR); позиция инвертируется при рендере */
  /** none = сравнивать не с чем (в прошлом периоде 0) — чип не показывается */
  dir: 'up' | 'down' | 'flat' | 'none';
}

export function delta(cur: number, prev: number): Delta {
  if (prev === 0) return { pct: null, text: '', dir: 'none' };
  const pct = ((cur - prev) / prev) * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return { pct: 0, text: '0%', dir: 'flat' };
  return { pct: rounded, text: `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toLocaleString('en-US')}%`, dir: rounded > 0 ? 'up' : 'down' };
}

export const isoAdd = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `2026-12-09` → `Dec 9` */
export const fmtDay = (iso: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}` : iso);

/** Дата в тихоокеанском времени — так считает дни Search Console. */
export const ptDate = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const pathOf = (url: string): string => {
  try {
    const u = new URL(url);
    return u.pathname === '/' ? '/' : u.pathname.replace(/\/$/, '') + (u.search ? u.search : '');
  } catch {
    return url;
  }
};

export async function pool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const k = next++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);
