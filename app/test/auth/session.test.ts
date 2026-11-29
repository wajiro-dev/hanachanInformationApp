import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { clearTokens, readTokens, writeTokens } from '../../src/auth/session.js';
import type { AuthTokens } from '../../src/auth/types.js';

const tokens: AuthTokens = { idToken: 'id.tok', accessToken: 'at.tok', refreshToken: 'rt.tok' };

function app(secure: boolean) {
  const a = new Hono();
  a.get('/write', (c) => {
    writeTokens(c, tokens, { secure });
    return c.text('ok');
  });
  a.get('/clear', (c) => {
    clearTokens(c, { secure });
    return c.text('ok');
  });
  a.get('/read', (c) => c.json(readTokens(c) ?? null));
  return a;
}

function setCookies(res: Response): string[] {
  return res.headers.getSetCookie();
}

describe('writeTokens', () => {
  it('sets three HttpOnly, SameSite=Lax cookies with a one day lifetime', async () => {
    const cookies = setCookies(await app(false).request('/write'));
    expect(cookies).toHaveLength(3);
    for (const name of ['hn_id=id.tok', 'hn_at=at.tok', 'hn_rt=rt.tok']) {
      const cookie = cookies.find((c) => c.startsWith(name));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/');
      expect(cookie).toContain('Max-Age=86400');
    }
  });

  it('adds Secure only when requested', async () => {
    const insecure = setCookies(await app(false).request('/write'));
    expect(insecure.some((c) => c.includes('Secure'))).toBe(false);
    const secure = setCookies(await app(true).request('/write'));
    expect(secure.every((c) => c.includes('Secure'))).toBe(true);
  });
});

describe('readTokens', () => {
  it('reads all three cookies', async () => {
    const res = await app(false).request('/read', {
      headers: { cookie: 'hn_id=id.tok; hn_at=at.tok; hn_rt=rt.tok' },
    });
    expect(await res.json()).toEqual(tokens);
  });

  it('returns undefined when any cookie is missing', async () => {
    const res = await app(false).request('/read', {
      headers: { cookie: 'hn_id=id.tok; hn_rt=rt.tok' },
    });
    expect(await res.json()).toBeNull();
  });

  it('returns undefined without cookies', async () => {
    expect(await (await app(false).request('/read')).json()).toBeNull();
  });
});

describe('clearTokens', () => {
  it('expires all three cookies', async () => {
    const cookies = setCookies(await app(true).request('/clear'));
    expect(cookies).toHaveLength(3);
    for (const name of ['hn_id=', 'hn_at=', 'hn_rt=']) {
      const cookie = cookies.find((c) => c.startsWith(name));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('Max-Age=0');
      expect(cookie).toContain('Path=/');
    }
  });
});
