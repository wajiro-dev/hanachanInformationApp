import { describe, expect, it } from 'vitest';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { fail } from '../../src/auth/types.js';
import { EMAIL, PASSWORD, postJson, registerUser, setupAuthApp } from './helpers.js';

interface ApiBody {
  ok: boolean;
  next?: string;
  error?: { kind: string; message: string };
}

const NEW_PASSWORD = 'Newpassw0rd1';

describe('POST /auth/forgot', () => {
  it('answers a registered and an unregistered email identically', async () => {
    const { app, provider } = setupAuthApp();
    await registerUser(provider);
    const known = await postJson(app, '/auth/forgot', { email: EMAIL });
    const unknown = await postJson(app, '/auth/forgot', { email: 'nobody@example.com' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    const knownBody = (await known.json()) as ApiBody;
    const unknownBody = (await unknown.json()) as ApiBody;
    expect(knownBody.ok).toBe(true);
    expect(knownBody.next).toBe('/reset-password?email=fan%40example.com');
    expect(unknownBody).toEqual({ ok: true, next: '/reset-password?email=nobody%40example.com' });
  });

  it('rejects a malformed email', async () => {
    const { app } = setupAuthApp();
    const res = await postJson(app, '/auth/forgot', { email: 'nope' });
    expect(res.status).toBe(400);
  });

  it('reports delivery failures and rate limits only', async () => {
    const failing = setupAuthApp((p) => ({
      ...p,
      forgotPassword: async () => fail('delivery_failed'),
    }));
    const delivery = await postJson(failing.app, '/auth/forgot', { email: EMAIL });
    expect(delivery.status).toBe(502);
    const limited = setupAuthApp((p) => ({
      ...p,
      forgotPassword: async () => fail('rate_limited'),
    }));
    const rate = await postJson(limited.app, '/auth/forgot', { email: EMAIL });
    expect(rate.status).toBe(429);
  });
});

describe('POST /auth/reset', () => {
  async function requested() {
    const ctx = setupAuthApp();
    await registerUser(ctx.provider);
    await postJson(ctx.app, '/auth/forgot', { email: EMAIL });
    return ctx;
  }

  it('changes the password and sends the user to the login page', async () => {
    const { app, provider } = await requested();
    const res = await postJson(app, '/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: '/login?reset=1' });
    expect(res.headers.getSetCookie()).toHaveLength(0);
    expect((await provider.signIn({ email: EMAIL, password: PASSWORD })).ok).toBe(false);
    expect((await provider.signIn({ email: EMAIL, password: NEW_PASSWORD })).ok).toBe(true);
  });

  it('rejects a wrong code', async () => {
    const { app } = await requested();
    const res = await postJson(app, '/auth/reset', {
      email: EMAIL,
      code: '999999',
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiBody).error?.kind).toBe('code_invalid');
  });

  it('rejects an expired code with its own error', async () => {
    const { app } = setupAuthApp((p) => ({
      ...p,
      confirmForgotPassword: async () => fail('code_expired'),
    }));
    const res = await postJson(app, '/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiBody).error?.kind).toBe('code_expired');
  });

  it('rejects a password that breaks the rules and shows the rules', async () => {
    const { app } = await requested();
    const res = await postJson(app, '/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: 'weak',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as ApiBody;
    expect(body.error?.kind).toBe('invalid_password');
    expect(body.error?.message).toContain('10文字以上');
  });

  it('rejects missing fields', async () => {
    const { app } = await requested();
    const res = await postJson(app, '/auth/reset', { email: EMAIL, code: LOCAL_CODE });
    expect(res.status).toBe(400);
  });

  it('keeps secrets out of logs and responses', async () => {
    const { app, logs } = await requested();
    const res = await postJson(app, '/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: NEW_PASSWORD,
    });
    const everything = `${logs()}\n${await res.text()}`;
    for (const secret of [NEW_PASSWORD, LOCAL_CODE, EMAIL]) {
      expect(everything).not.toContain(secret);
    }
  });
});
