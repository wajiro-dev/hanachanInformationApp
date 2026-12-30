import type { Context, MiddlewareHandler } from 'hono';
import type { Logger } from 'pino';
import type { AppEnv, CurrentUser } from '../http/feature-module.js';
import type { AuthProvider } from './provider.js';
import { clearTokens, readTokens, writeTokens, type SessionCookieOptions } from './session.js';

export const PUBLIC_PATHS: readonly string[] = [
  '/healthz',
  '/login',
  '/signup',
  '/signup/confirm',
  '/forgot-password',
  '/reset-password',
  '/privacy',
  '/unsubscribe',
  '/notifications/client.js',
  '/assets/app.css',
];

export const PUBLIC_PREFIXES: readonly string[] = ['/auth/'];

const LOGIN_PATH = '/login';
const SESSION_FREE_PATH = '/healthz';

export function isPublicPath(path: string): boolean {
  if (path.includes('%') || path.includes('//')) return false;
  const segments = path.split('/');
  if (segments.includes('..') || segments.includes('.')) return false;
  const normalized = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  if (PUBLIC_PATHS.includes(normalized)) return true;
  return PUBLIC_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export interface AuthGateOptions {
  readonly provider: AuthProvider;
  readonly cookies: SessionCookieOptions;
  readonly logger: Logger;
}

export function createAuthGate(options: AuthGateOptions): MiddlewareHandler<AppEnv> {
  const { provider, cookies, logger } = options;

  const resolveUser = async (c: Context<AppEnv>): Promise<CurrentUser | undefined> => {
    const tokens = readTokens(c);
    if (tokens === undefined) return undefined;
    const check = await provider.verifySession(tokens);
    if (check.kind === 'ok') return check.user;
    if (check.kind === 'invalid') {
      clearTokens(c, cookies);
      return undefined;
    }
    const refreshed = await provider.refresh({ refreshToken: tokens.refreshToken });
    if (!refreshed.ok) {
      if (refreshed.error.kind === 'invalid_credentials') clearTokens(c, cookies);
      else logger.warn({ event: 'auth.refresh', result: refreshed.error.kind }, 'refresh failed');
      return undefined;
    }
    const verified = await provider.verifySession(refreshed.value);
    if (verified.kind !== 'ok') {
      clearTokens(c, cookies);
      return undefined;
    }
    writeTokens(c, refreshed.value, cookies);
    return verified.user;
  };

  return async (c, next) => {
    const path = c.req.path;
    const isPublic = isPublicPath(path);
    const user = path === SESSION_FREE_PATH ? undefined : await resolveUser(c);
    c.set('user', user);
    if (isPublic || user !== undefined) return next();
    const wantsPage =
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      (c.req.header('accept') ?? '').includes('text/html');
    return wantsPage ? c.redirect(LOGIN_PATH, 302) : c.json({ error: 'unauthenticated' }, 401);
  };
}
