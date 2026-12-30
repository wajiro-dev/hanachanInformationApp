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

const PENDING_EMAIL_COOKIE = 'hn_pe';
const PENDING_EMAIL_MAX_AGE_SECONDS = 15 * 60;

export function writePendingEmail(c: Context, email: string, options: SessionCookieOptions): void {
  setCookie(c, PENDING_EMAIL_COOKIE, encodeURIComponent(email), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: PENDING_EMAIL_MAX_AGE_SECONDS,
    secure: options.secure,
  });
}

export function readPendingEmail(c: Context): string | undefined {
  const value = getCookie(c, PENDING_EMAIL_COOKIE);
  if (value === undefined) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

export function clearPendingEmail(c: Context, options: SessionCookieOptions): void {
  deleteCookie(c, PENDING_EMAIL_COOKIE, { path: '/', secure: options.secure });
}
