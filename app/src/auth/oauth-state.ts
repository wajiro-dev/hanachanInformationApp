import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { SessionCookieOptions } from './session.js';

const OAUTH_COOKIE = 'hn_oauth';
const OAUTH_MAX_AGE_SECONDS = 600;
const RANDOM_BYTES = 32;

export interface OAuthStart {
  readonly state: string;
  readonly codeChallenge: string;
}

const randomToken = () => randomBytes(RANDOM_BYTES).toString('base64url');

export function beginOAuth(c: Context, options: SessionCookieOptions): OAuthStart {
  const state = randomToken();
  const codeVerifier = randomToken();
  setCookie(c, OAUTH_COOKIE, `${state}.${codeVerifier}`, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: OAUTH_MAX_AGE_SECONDS,
    secure: options.secure,
  });
  return { state, codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url') };
}

export function consumeOAuth(
  c: Context,
  state: string,
): { readonly codeVerifier: string } | undefined {
  const raw = getCookie(c, OAUTH_COOKIE);
  if (raw === undefined) return undefined;
  deleteCookie(c, OAUTH_COOKIE, { path: '/' });
  const [storedState, codeVerifier] = raw.split('.');
  if (!storedState || !codeVerifier) return undefined;
  const expected = Buffer.from(storedState);
  const actual = Buffer.from(state);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return undefined;
  return { codeVerifier };
}
