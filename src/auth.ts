// Вход в панель. Один секрет (AUTH_SECRET): его вводят на /login, им же подписана cookie сессии.
// Состояния на сервере нет: cookie = <exp>.<HMAC-SHA256("ygsc|"+exp)>, живёт 30 дней.
import type { Env } from './env.ts';
import { html } from './util.ts';
import { loginPage } from './render.ts';

export const COOKIE = 'ygsc_session';
export const SESSION_SECONDS = 30 * 24 * 3600;
export const CLEAR_COOKIE = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
const MAX_KEY_LENGTH = 512;

const enc = new TextEncoder();

/** base64url без padding — то, что допустимо в cookie. */
const toB64 = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromB64 = (s: string): Uint8Array | null => {
  try {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
};

const hmac = async (secret: string, data: string): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
};

const sha256 = async (s: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Сравнение, время которого не зависит от позиции первого несовпавшего байта. */
const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

/** Введённый ключ сравнивается с секретом по SHA-256 — время не выдаёт ни длину секрета, ни префикс. */
export async function keyMatches(secret: string, given: string): Promise<boolean> {
  if (given.length > MAX_KEY_LENGTH) return false;
  const [a, b] = await Promise.all([sha256(secret), sha256(given)]);
  return equalBytes(a, b);
}

const signature = (secret: string, exp: number): Promise<Uint8Array> => hmac(secret, `ygsc|${exp}`);

export async function sessionCookie(secret: string, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${COOKIE}=${exp}.${toB64(await signature(secret, exp))}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

/** Действительна ли сессия из заголовка Cookie. */
export async function hasSession(cookieHeader: string | null, secret: string, now = Date.now()): Promise<boolean> {
  const prefix = COOKIE + '=';
  const raw = (cookieHeader ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
  const dot = raw?.indexOf('.') ?? -1;
  if (!raw || dot < 1) return false;
  const expStr = raw.slice(0, dot);
  if (!/^\d{1,12}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (exp * 1000 <= now) return false;
  const sig = fromB64(raw.slice(dot + 1));
  return sig !== null && equalBytes(sig, await signature(secret, exp));
}

/** Куда вернуть после входа: только путь внутри панели — без «//», обратных слэшей и управляющих символов, иначе «/». */
export function safeNext(raw: string | null | undefined): string {
  const s = raw ?? '';
  return (s === '/' || /^\/(?![/\\])/.test(s)) && !/[\s\\]/.test(s) ? s : '/';
}

/** POST принимается только со своего origin (страховка к SameSite=Lax). */
export const sameOrigin = (req: Request, url: URL): boolean => req.method === 'GET' || (req.headers.get('Origin') ?? url.origin) === url.origin;

/** /login и /logout. Вызывается только при заданном AUTH_SECRET. */
export async function authRoutes(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const secret = env.AUTH_SECRET as string;

  if (url.pathname === '/logout') {
    if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
    return new Response(null, { status: 303, headers: { Location: `${url.origin}/login`, 'Set-Cookie': CLEAR_COOKIE } });
  }

  const next = safeNext(url.searchParams.get('next'));
  if (req.method !== 'POST') return html(loginPage(null, next));

  const form = await req.formData();
  const key = String(form.get('key') ?? '').trim();
  const to = safeNext(String(form.get('next') ?? next));
  const ip = req.headers.get('CF-Connecting-IP') ?? 'local';
  if (!(await env.LOGIN_LIMIT.limit({ key: ip })).success) return html(loginPage('Слишком много попыток — подождите минуту.', to), 429);
  if (!(await keyMatches(secret, key))) return html(loginPage('Неверный ключ.', to), 401);
  return new Response(null, { status: 303, headers: { Location: `${url.origin}${to}`, 'Set-Cookie': await sessionCookie(secret) } });
}
