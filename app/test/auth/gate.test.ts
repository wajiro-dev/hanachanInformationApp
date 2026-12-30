import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { createAuthGate, isPublicPath } from '../../src/auth/gate.js';
import { createLocalAuthProvider, LOCAL_CODE } from '../../src/auth/local-provider.js';
import type { AuthProvider } from '../../src/auth/provider.js';
import type { AuthTokens } from '../../src/auth/types.js';
import type { AppEnv } from '../../src/http/feature-module.js';
import { createLogger } from '../../src/logging/logger.js';

const EMAIL = 'fan@example.com';
const PASSWORD = 'Abcdefgh12';
const logger = createLogger({ stage: 'dev', connectionMode: 'local', logLevel: 'error' });

function cookieOf(tokens: AuthTokens): string {
  return `hn_id=${tokens.idToken}; hn_at=${tokens.accessToken}; hn_rt=${tokens.refreshToken}`;
}

async function setup(wrap?: (provider: AuthProvider) => AuthProvider) {
  let now = 1_000_000;
  const base = createLocalAuthProvider({ now: () => now });
  const provider = wrap ? wrap(base) : base;
  await base.signUp({ email: EMAIL, password: PASSWORD });
  await base.confirmSignUp({ email: EMAIL, code: LOCAL_CODE });
  const signed = await base.signIn({ email: EMAIL, password: PASSWORD });
  if (!signed.ok) throw new Error('sign in failed');

  const app = new Hono<AppEnv>();
  app.use('*', createAuthGate({ provider, cookies: { secure: false }, logger }));
  const whoami = (c: import('hono').Context<AppEnv>) => c.json({ user: c.get('user') ?? null });
  for (const path of [
    '/healthz',
    '/login',
    '/signup',
    '/signup/confirm',
    '/forgot-password',
    '/reset-password',
    '/privacy',
    '/unsubscribe',
    '/notifications',
    '/notifications/client.js',
    '/auth/google',
    '/auth/assets/client.js',
    '/secret',
    '/authx',
    '/',
  ]) {
    app.get(path, whoami);
  }
  app.post('/secret', whoami);
  app.post('/notifications', whoami);
  app.onError((_err, c) => c.json({ error: 'internal_error' }, 500));
  return { app, tokens: signed.value, advance: (ms: number) => void (now += ms), provider };
}

const html = { accept: 'text/html,application/xhtml+xml' };

describe('isPublicPath', () => {
  it.each([
    '/healthz',
    '/healthz/',
    '/login',
    '/signup',
    '/signup/confirm',
    '/forgot-password',
    '/reset-password',
    '/privacy',
    '/unsubscribe',
    '/notifications/client.js',
    '/assets/app.css',
    '/auth/login',
    '/auth/assets/client.js',
  ])('allows %s', (path) => {
    expect(isPublicPath(path)).toBe(true);
  });

  it.each([
    '/',
    '/secret',
    '//healthz',
    '/Login',
    '/HEALTHZ',
    '/authx',
    '/auth',
    '/auth/../secret',
    '/auth/%2e%2e/secret',
    '/healthz%2F..%2Fsecret',
    '/auth//x',
    '/login/extra',
    '/notifications',
    '/notifications/settings',
    '/unsubscribe/extra',
    '/notifications/client.js/x',
    '/assets',
    '/assets/app.css/x',
    '/assets/other.css',
  ])('denies %s', (path) => {
    expect(isPublicPath(path)).toBe(false);
  });
});

describe('unauthenticated requests', () => {
  it('lets public paths through without a session', async () => {
    const { app } = await setup();
    for (const path of ['/healthz', '/login', '/signup', '/privacy', '/auth/google']) {
      expect((await app.request(path)).status).toBe(200);
    }
  });

  it('lets the unsubscribe page and notification script through without a session', async () => {
    const { app } = await setup();
    for (const path of ['/unsubscribe', '/notifications/client.js'])
      expect((await app.request(path)).status).toBe(200);
  });

  it('requires login for the notification settings page and API', async () => {
    const { app } = await setup();
    const page = await app.request('/notifications', { headers: html });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/login');
    const api = await app.request('/notifications', { method: 'POST' });
    expect(api.status).toBe(401);
  });

  it('redirects page requests to the login page', async () => {
    const { app } = await setup();
    for (const path of ['/', '/secret']) {
      const res = await app.request(path, { headers: html });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/login');
    }
    const head = await app.request('/secret', { method: 'HEAD', headers: html });
    expect(head.status).toBe(302);
  });

  it('answers non-page requests with 401 JSON and never reaches the handler', async () => {
    const { app } = await setup();
    const get = await app.request('/secret', { headers: { accept: 'application/json' } });
    expect(get.status).toBe(401);
    expect(await get.json()).toEqual({ error: 'unauthenticated' });
    const noAccept = await app.request('/secret');
    expect(noAccept.status).toBe(401);
    const post = await app.request('/secret', { method: 'POST', headers: html });
    expect(post.status).toBe(401);
  });

  it('denies paths that only look like public ones', async () => {
    const { app } = await setup();
    for (const path of ['//healthz', '/authx', '/Login', '/auth%2f..%2fsecret']) {
      expect((await app.request(path, { headers: html })).status).toBe(302);
    }
  });
});

describe('sessions', () => {
  it('passes a valid session and exposes the user', async () => {
    const { app, tokens } = await setup();
    const res = await app.request('/secret', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { email: EMAIL } });
  });

  it('exposes the user on public paths too', async () => {
    const { app, tokens } = await setup();
    const res = await app.request('/login', { headers: { cookie: cookieOf(tokens) } });
    expect(await res.json()).toMatchObject({ user: { email: EMAIL } });
  });

  it('does not verify the session for the health check', async () => {
    const verify = vi.fn();
    const { app, tokens } = await setup((p) => ({ ...p, verifySession: verify }));
    await app.request('/healthz', { headers: { cookie: cookieOf(tokens) } });
    expect(verify).not.toHaveBeenCalled();
  });

  it('refreshes an expired id token and updates the cookies', async () => {
    const { app, tokens, advance } = await setup();
    advance(2 * 60 * 60 * 1000);
    const res = await app.request('/secret', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { email: EMAIL } });
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith('hn_id=') && !c.includes(tokens.idToken))).toBe(true);
    expect(cookies.some((c) => c.startsWith('hn_rt=' + tokens.refreshToken))).toBe(true);
  });

  it('clears the cookies and denies when the refresh token has expired', async () => {
    const { app, tokens, advance } = await setup();
    advance(25 * 60 * 60 * 1000);
    const res = await app.request('/secret', {
      headers: { ...html, cookie: cookieOf(tokens) },
    });
    expect(res.status).toBe(302);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(3);
    expect(cookies.every((c) => c.includes('Max-Age=0'))).toBe(true);
  });

  it('keeps the cookies when the refresh fails for a transient reason', async () => {
    const { app, tokens, advance } = await setup((p) => ({
      ...p,
      refresh: async () => ({ ok: false, error: { kind: 'unavailable' } }),
    }));
    advance(2 * 60 * 60 * 1000);
    const res = await app.request('/secret', { headers: { ...html, cookie: cookieOf(tokens) } });
    expect(res.status).toBe(302);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it('clears forged tokens and denies', async () => {
    const { app } = await setup();
    const res = await app.request('/secret', {
      headers: { accept: 'application/json', cookie: 'hn_id=x; hn_at=y; hn_rt=z' },
    });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie().every((c) => c.includes('Max-Age=0'))).toBe(true);
  });

  it('lets a public page through and clears invalid cookies', async () => {
    const { app } = await setup();
    const res = await app.request('/login', { headers: { cookie: 'hn_id=x; hn_at=y; hn_rt=z' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: null });
    expect(res.headers.getSetCookie()).toHaveLength(3);
  });

  it('denies after sign out', async () => {
    const { app, tokens, provider } = await setup();
    await provider.signOut({ accessToken: tokens.accessToken });
    const res = await app.request('/secret', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(401);
  });

  it('fails closed without clearing cookies when verification breaks', async () => {
    const { app, tokens } = await setup((p) => ({
      ...p,
      verifySession: async () => {
        throw new Error('jwks unavailable');
      },
    }));
    const res = await app.request('/secret', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });
});
