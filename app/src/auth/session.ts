import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthTokens } from './types.js';

export const SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;

const ID_COOKIE = 'hn_id';
const ACCESS_COOKIE = 'hn_at';
const REFRESH_COOKIE = 'hn_rt';

export interface SessionCookieOptions {
  readonly secure: boolean;
}

export function readTokens(c: Context): AuthTokens | undefined {
  const idToken = getCookie(c, ID_COOKIE);
  const accessToken = getCookie(c, ACCESS_COOKIE);
  const refreshToken = getCookie(c, REFRESH_COOKIE);
  if (!idToken || !accessToken || !refreshToken) return undefined;
  return { idToken, accessToken, refreshToken };
}

export function writeTokens(c: Context, tokens: AuthTokens, options: SessionCookieOptions): void {
  const attributes = {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
    secure: options.secure,
  } as const;
  setCookie(c, ID_COOKIE, tokens.idToken, attributes);
  setCookie(c, ACCESS_COOKIE, tokens.accessToken, attributes);
  setCookie(c, REFRESH_COOKIE, tokens.refreshToken, attributes);
}

export function clearTokens(c: Context, options: SessionCookieOptions): void {
  for (const name of [ID_COOKIE, ACCESS_COOKIE, REFRESH_COOKIE]) {
    deleteCookie(c, name, { path: '/', secure: options.secure });
  }
}
