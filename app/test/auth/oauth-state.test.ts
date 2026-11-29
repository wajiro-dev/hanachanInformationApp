import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { beginOAuth, consumeOAuth, type OAuthStart } from '../../src/auth/oauth-state.js';

function app(secure = false) {
  const a = new Hono();
  let started: OAuthStart | undefined;
  a.get('/begin', (c) => {
    started = beginOAuth(c, { secure });
    return c.json(started);
  });
  a.get('/consume', (c) => {
    const result = consumeOAuth(c, c.req.query('state') ?? '');
    return c.json(result ?? null);
  });
  return { a, started: () => started };
}

function cookieHeader(res: Response): string {
  return res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

describe('beginOAuth', () => {
  it('sets a short lived HttpOnly cookie and returns state and the S256 challenge', async () => {
    const { a } = app(true);
    const res = await a.request('/begin');
    const start = (await res.json()) as OAuthStart;
    const raw = res.headers.getSetCookie()[0] ?? '';
    expect(raw).toContain('hn_oauth=');
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('SameSite=Lax');
    expect(raw).toContain('Max-Age=600');
    expect(raw).toContain('Secure');
    expect(start.state.length).toBeGreaterThanOrEqual(32);
    const verifier = decodeURIComponent(cookieHeader(res).split('=')[1] ?? '').split('.')[1] ?? '';
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(start.codeChallenge).toBe(expected);
  });

  it('produces different values each time', async () => {
    const { a } = app();
    const one = (await (await a.request('/begin')).json()) as OAuthStart;
    const two = (await (await a.request('/begin')).json()) as OAuthStart;
    expect(one.state).not.toBe(two.state);
  });
});

describe('consumeOAuth', () => {
  it('returns the verifier when the state matches and deletes the cookie', async () => {
    const { a } = app();
    const begin = await a.request('/begin');
    const start = (await begin.json()) as OAuthStart;
    const res = await a.request(`/consume?state=${start.state}`, {
      headers: { cookie: cookieHeader(begin) },
    });
    const body = (await res.json()) as { codeVerifier: string } | null;
    expect(body?.codeVerifier.length).toBeGreaterThanOrEqual(32);
    const cleared = res.headers.getSetCookie()[0] ?? '';
    expect(cleared).toContain('hn_oauth=');
    expect(cleared).toContain('Max-Age=0');
  });

  it('returns undefined when the state does not match', async () => {
    const { a } = app();
    const begin = await a.request('/begin');
    const res = await a.request('/consume?state=wrong', {
      headers: { cookie: cookieHeader(begin) },
    });
    expect(await res.json()).toBeNull();
  });

  it('returns undefined without the cookie', async () => {
    const { a } = app();
    const res = await a.request('/consume?state=anything');
    expect(await res.json()).toBeNull();
  });

  it('cannot be reused once the cookie has been consumed', async () => {
    const { a } = app();
    const begin = await a.request('/begin');
    const start = (await begin.json()) as OAuthStart;
    const cookie = cookieHeader(begin);
    await a.request(`/consume?state=${start.state}`, { headers: { cookie } });
    const second = await a.request(`/consume?state=${start.state}`);
    expect(await second.json()).toBeNull();
  });
});
