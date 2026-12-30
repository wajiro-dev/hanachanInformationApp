import { describe, expect, it, vi } from 'vitest';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import type { AuthProvider } from '../../src/auth/provider.js';
import { fail } from '../../src/auth/types.js';
import {
  EMAIL,
  ORIGIN,
  PASSWORD,
  cookieOf,
  loginTokens,
  parseCookies,
  postJson,
  registerUser,
  setupAuthApp,
} from './helpers.js';

interface ApiBody {
  ok: boolean;
  next?: string;
  error?: { kind: string; message: string };
}

describe('same-origin protection', () => {
  it('rejects posts without the allowed origin or JSON content type', async () => {
    const { app } = setupAuthApp();
    const noOrigin = await app.request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(noOrigin.status).toBe(403);
    const form = await app.request('/auth/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=b',
    });
    expect(form.status).toBe(403);
  });
});

describe('POST /auth/signup', () => {
  it('rejects a malformed email and a weak password without calling the provider', async () => {
    const { app, provider } = setupAuthApp();
    const spy = vi.spyOn(provider, 'signUp');
    const badEmail = await postJson(app, '/auth/signup', { email: 'nope', password: PASSWORD });
    expect(badEmail.status).toBe(400);
    expect(((await badEmail.json()) as ApiBody).error?.kind).toBe('invalid_input');
    const weak = await postJson(app, '/auth/signup', { email: EMAIL, password: 'short' });
    expect(weak.status).toBe(400);
    const body = (await weak.json()) as ApiBody;
    expect(body.error?.kind).toBe('invalid_password');
    expect(body.error?.message).toContain('10文字以上');
    expect(spy).not.toHaveBeenCalled();
  });

  it('answers a new and an existing email identically', async () => {
    const { app } = setupAuthApp();
    const first = await postJson(app, '/auth/signup', { email: EMAIL, password: PASSWORD });
    const second = await postJson(app, '/auth/signup', { email: EMAIL, password: PASSWORD });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      next: '/signup/confirm',
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      ok: true,
      next: '/signup/confirm',
    });
  });

  it('treats a non-JSON body as invalid input', async () => {
    const { app } = setupAuthApp();
    const res = await app.request('/auth/signup', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });

  it('reports a delivery failure instead of pretending success', async () => {
    const { app } = setupAuthApp((p) => ({ ...p, signUp: async () => fail('delivery_failed') }));
    const res = await postJson(app, '/auth/signup', { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(502);
    expect(((await res.json()) as ApiBody).error?.kind).toBe('delivery_failed');
  });
});

describe('POST /auth/confirm', () => {
  async function signedUp() {
    const ctx = setupAuthApp();
    await postJson(ctx.app, '/auth/signup', { email: EMAIL, password: PASSWORD });
    return ctx;
  }

  it('confirms and signs in right away when the password is passed', async () => {
    const { app } = await signedUp();
    const res = await postJson(app, '/auth/confirm', {
      email: EMAIL,
      code: LOCAL_CODE,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: '/' });
    const cookies = parseCookies(res);
    expect(Object.keys(cookies).sort()).toEqual(['hn_at', 'hn_id', 'hn_pe', 'hn_rt']);
    const secret = await app.request('/secret', {
      headers: { cookie: `hn_id=${cookies.hn_id}; hn_at=${cookies.hn_at}; hn_rt=${cookies.hn_rt}` },
    });
    expect(secret.status).toBe(200);
  });

  it('confirms only and sends the user to the login page without a password', async () => {
    const { app } = await signedUp();
    const res = await postJson(app, '/auth/confirm', { email: EMAIL, code: LOCAL_CODE });
    expect(await res.json()).toEqual({ ok: true, next: '/login?confirmed=1' });
    expect(res.headers.getSetCookie()).toEqual(['hn_pe=; Max-Age=0; Path=/']);
  });

  it('still counts the confirmation when the follow-up sign in fails', async () => {
    const { app, provider } = await signedUp();
    const res = await postJson(app, '/auth/confirm', {
      email: EMAIL,
      code: LOCAL_CODE,
      password: 'Different123',
    });
    expect(await res.json()).toEqual({ ok: true, next: '/login?confirmed=1' });
    expect(res.headers.getSetCookie()).toEqual(['hn_pe=; Max-Age=0; Path=/']);
    expect((await provider.signIn({ email: EMAIL, password: PASSWORD })).ok).toBe(true);
  });

  it('rejects a wrong code and does not sign in', async () => {
    const { app } = await signedUp();
    const res = await postJson(app, '/auth/confirm', {
      email: EMAIL,
      code: '999999',
      password: PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiBody).error?.kind).toBe('code_invalid');
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it('rejects missing fields', async () => {
    const { app } = await signedUp();
    const res = await postJson(app, '/auth/confirm', { email: EMAIL });
    expect(res.status).toBe(400);
  });
});

describe('POST /auth/resend', () => {
  it('succeeds for any well-formed email', async () => {
    const { app } = setupAuthApp();
    const res = await postJson(app, '/auth/resend', { email: 'nobody@example.com' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('reports a delivery failure', async () => {
    const { app } = setupAuthApp((p) => ({
      ...p,
      resendConfirmation: async () => fail('delivery_failed'),
    }));
    const res = await postJson(app, '/auth/resend', { email: EMAIL });
    expect(res.status).toBe(502);
  });
});

describe('POST /auth/login', () => {
  it('signs in with secure cookie attributes and points to the first page', async () => {
    const { app, provider } = setupAuthApp();
    await registerUser(provider);
    const res = await postJson(app, '/auth/login', { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: '/' });
    const raw = res.headers.getSetCookie();
    expect(raw).toHaveLength(3);
    expect(raw.every((c) => c.includes('HttpOnly') && c.includes('Max-Age=86400'))).toBe(true);
  });

  it('uses one message for a wrong password and an unknown email', async () => {
    const { app, provider } = setupAuthApp();
    await registerUser(provider);
    const wrong = await postJson(app, '/auth/login', { email: EMAIL, password: 'Wrongpass123' });
    const unknown = await postJson(app, '/auth/login', {
      email: 'nobody@example.com',
      password: PASSWORD,
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  it('reports an unconfirmed account, a lockout and malformed input distinctly', async () => {
    const { app, provider } = setupAuthApp();
    await provider.signUp({ email: EMAIL, password: PASSWORD });
    const unconfirmed = await postJson(app, '/auth/login', { email: EMAIL, password: PASSWORD });
    expect(unconfirmed.status).toBe(403);
    expect(((await unconfirmed.json()) as ApiBody).error?.kind).toBe('unconfirmed');

    await provider.confirmSignUp({ email: EMAIL, code: LOCAL_CODE });
    for (let i = 0; i < 5; i++) {
      await postJson(app, '/auth/login', { email: EMAIL, password: 'Wrongpass123' });
    }
    const locked = await postJson(app, '/auth/login', { email: EMAIL, password: PASSWORD });
    expect(locked.status).toBe(429);
    const body = (await locked.json()) as ApiBody;
    expect(body.error?.kind).toBe('locked_out');
    expect(body.error?.message).toContain('しばらくログインできません');

    const malformed = await postJson(app, '/auth/login', { email: 5, password: null });
    expect(malformed.status).toBe(400);
  });
});

describe('POST /auth/logout', () => {
  it('clears the cookies, revokes the session and points to the login page', async () => {
    const { app, provider } = setupAuthApp();
    const tokens = await loginTokens(provider);
    const res = await postJson(app, '/auth/logout', {}, cookieOf(tokens));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: '/login' });
    const raw = res.headers.getSetCookie();
    expect(raw).toHaveLength(3);
    expect(raw.every((c) => c.includes('Max-Age=0'))).toBe(true);
    expect(await provider.verifySession(tokens)).toEqual({ kind: 'invalid' });
    const after = await app.request('/secret', { headers: { cookie: cookieOf(tokens) } });
    expect(after.status).toBe(401);
  });

  it('works without a session', async () => {
    const { app } = setupAuthApp();
    const res = await postJson(app, '/auth/logout', {});
    expect(await res.json()).toEqual({ ok: true, next: '/login' });
  });
});

describe('secrets never leak', () => {
  it('keeps passwords, codes and tokens out of logs and responses', async () => {
    const { app, provider, logs } = setupAuthApp();
    const bodies: string[] = [];
    const track = async (res: Response) => {
      bodies.push(await res.text());
      return res;
    };
    await track(await postJson(app, '/auth/signup', { email: EMAIL, password: PASSWORD }));
    await track(
      await postJson(app, '/auth/confirm', { email: EMAIL, code: LOCAL_CODE, password: PASSWORD }),
    );
    const login = await track(
      await postJson(app, '/auth/login', { email: EMAIL, password: 'Wrongpass123' }),
    );
    expect(login.status).toBe(401);
    const signed = await provider.signIn({ email: EMAIL, password: PASSWORD });
    if (!signed.ok) throw new Error('sign in failed');
    await track(await postJson(app, '/auth/logout', {}, cookieOf(signed.value)));
    const everything = `${logs()}\n${bodies.join('\n')}`;
    for (const secret of [PASSWORD, 'Wrongpass123', LOCAL_CODE, signed.value.idToken, EMAIL]) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe('provider type', () => {
  it('is usable through the AuthProvider interface', () => {
    const { provider } = setupAuthApp();
    const asInterface: AuthProvider = provider;
    expect(typeof asInterface.signIn).toBe('function');
  });
});
