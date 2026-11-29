import { describe, expect, it } from 'vitest';
import { fail } from '../../src/auth/types.js';
import { cookieOf, loginTokens, parseCookies, setupAuthApp } from './helpers.js';

async function begin(app: ReturnType<typeof setupAuthApp>['app']) {
  const res = await app.request('/auth/google');
  const cookies = parseCookies(res);
  return {
    res,
    location: res.headers.get('location') ?? '',
    oauthCookie: `hn_oauth=${cookies.hn_oauth ?? ''}`,
  };
}

describe('GET /auth/google', () => {
  it('redirects to the provider URL and sets the one-time state cookie', async () => {
    const { app } = setupAuthApp();
    const { res, location } = await begin(app);
    expect(res.status).toBe(302);
    const url = new URL(location, 'http://localhost');
    expect(url.pathname).toBe('/auth/callback');
    expect((url.searchParams.get('state') ?? '').length).toBeGreaterThanOrEqual(32);
    const raw = res.headers.getSetCookie()[0] ?? '';
    expect(raw).toContain('hn_oauth=');
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('Max-Age=600');
  });

  it('is public and redirects an already logged-in user to the first page', async () => {
    const { app, provider } = setupAuthApp();
    const tokens = await loginTokens(provider);
    const res = await app.request('/auth/google', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
  });

  it('sends the user back to the login page when the provider cannot start', async () => {
    const { app } = setupAuthApp((p) => ({
      ...p,
      startGoogleLogin: async () => fail('unavailable'),
    }));
    const res = await app.request('/auth/google');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?error=unavailable');
  });
});

describe('GET /auth/callback', () => {
  it('signs in, sets the session cookies and clears the state cookie', async () => {
    const { app } = setupAuthApp();
    const { location, oauthCookie } = await begin(app);
    const res = await app.request(location, { headers: { cookie: oauthCookie } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    const cookies = parseCookies(res);
    expect(Object.keys(cookies).sort()).toEqual(['hn_at', 'hn_id', 'hn_oauth', 'hn_rt']);
    expect(cookies.hn_oauth).toBe('');
    const secret = await app.request('/secret', {
      headers: { cookie: `hn_id=${cookies.hn_id}; hn_at=${cookies.hn_at}; hn_rt=${cookies.hn_rt}` },
    });
    expect(await secret.json()).toMatchObject({ user: { email: 'local-google@example.com' } });
  });

  it('rejects a state mismatch', async () => {
    const { app } = setupAuthApp();
    const { oauthCookie } = await begin(app);
    const res = await app.request('/auth/callback?code=local-google&state=wrong', {
      headers: { cookie: oauthCookie },
    });
    expect(res.headers.get('location')).toBe('/login?error=google_denied');
    expect(parseCookies(res).hn_id).toBeUndefined();
  });

  it('rejects a callback without the state cookie', async () => {
    const { app } = setupAuthApp();
    const res = await app.request('/auth/callback?code=local-google&state=anything');
    expect(res.headers.get('location')).toBe('/login?error=google_denied');
  });

  it('rejects a callback without a code', async () => {
    const { app } = setupAuthApp();
    const { oauthCookie } = await begin(app);
    const res = await app.request('/auth/callback', { headers: { cookie: oauthCookie } });
    expect(res.headers.get('location')).toBe('/login?error=google_denied');
  });

  it('reports a denied consent', async () => {
    const { app } = setupAuthApp();
    const { oauthCookie } = await begin(app);
    const res = await app.request('/auth/callback?error=access_denied&state=x', {
      headers: { cookie: oauthCookie },
    });
    expect(res.headers.get('location')).toBe('/login?error=google_denied');
    expect(parseCookies(res).hn_oauth).toBe('');
  });

  it('reports a missing verified email from the sign-up trigger', async () => {
    const { app } = setupAuthApp();
    const { oauthCookie } = await begin(app);
    const description = encodeURIComponent('PreSignUp failed with error google_email_unverified.');
    const res = await app.request(
      `/auth/callback?error=server_error&error_description=${description}&state=x`,
      { headers: { cookie: oauthCookie } },
    );
    expect(res.headers.get('location')).toBe('/login?error=google_email_unverified');
  });

  it('maps a failed token exchange to the login page with the reason', async () => {
    const { app } = setupAuthApp((p) => ({
      ...p,
      completeGoogleLogin: async () => fail('unavailable'),
    }));
    const { location, oauthCookie } = await begin(app);
    const res = await app.request(location, { headers: { cookie: oauthCookie } });
    expect(res.headers.get('location')).toBe('/login?error=unavailable');
    expect(res.headers.getSetCookie().some((c) => c.startsWith('hn_id='))).toBe(false);
  });

  it('does not log the authorization code or tokens', async () => {
    const { app, logs } = setupAuthApp();
    const { location, oauthCookie } = await begin(app);
    const state = new URL(location, 'http://localhost').searchParams.get('state') ?? '';
    const res = await app.request(location, { headers: { cookie: oauthCookie } });
    const idToken = parseCookies(res).hn_id ?? '';
    const output = logs();
    expect(output).not.toContain('code=local-google');
    expect(output).not.toContain(state);
    expect(output).not.toContain(idToken);
  });
});
