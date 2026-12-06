import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/index.js';
import { createFeed } from '../../src/feed/index.js';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'debug',
  aws: undefined,
};

const EMAIL = 'fan@example.com';
const PASSWORD = 'Abcdefgh12';
const NEW_PASSWORD = 'Newpassw0rd1';

function browser() {
  const lines: string[] = [];
  const logger = createLogger(config, { write: (s: string) => void lines.push(s) });
  const services = createServiceRegistry({ config, logger });
  const auth = createAuth({ config, logger, services });
  const app = createApp({
    config,
    logger,
    services,
    gate: auth.gate,
    modules: [auth.module, createFeed({ logger }).module],
  });
  const jar = new Map<string, string>();

  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const absorb = (res: Response) => {
    for (const raw of res.headers.getSetCookie()) {
      const [pair, ...attrs] = raw.split(';');
      const [name, ...rest] = (pair ?? '').split('=');
      if (!name) continue;
      const expired = attrs.some((a) => a.trim().toLowerCase() === 'max-age=0');
      if (expired) jar.delete(name);
      else jar.set(name, rest.join('='));
    }
    return res;
  };
  const send = async (path: string, init: RequestInit = {}) =>
    absorb(
      await app.request(path, {
        ...init,
        headers: {
          accept: 'text/html',
          ...(init.headers as Record<string, string>),
          cookie: cookieHeader(),
        },
      }),
    );
  const post = (path: string, body: unknown) =>
    send(path, {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { send, post, jar, logs: () => lines.join('\n') };
}

describe('sign up, confirm and land signed in', () => {
  it('goes from the sign-up form to the top page without re-entering the password, then logs out', async () => {
    const b = browser();
    expect((await b.send('/', {})).status).toBe(302);

    const signup = await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    expect(((await signup.json()) as { ok: boolean }).ok).toBe(true);
    expect(b.jar.size).toBe(0);

    const confirm = await b.post('/auth/confirm', {
      email: EMAIL,
      code: LOCAL_CODE,
      password: PASSWORD,
    });
    expect(await confirm.json()).toEqual({ ok: true, next: '/' });

    const top = await b.send('/news');
    expect(top.status).toBe(200);
    expect(await top.text()).toContain(EMAIL);

    const logout = await b.post('/auth/logout', {});
    expect(await logout.json()).toEqual({ ok: true, next: '/login' });
    expect(b.jar.size).toBe(0);
    expect((await b.send('/')).status).toBe(302);
  });

  it('falls back to the login page when the password was lost before the code was entered', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    const confirm = await b.post('/auth/confirm', { email: EMAIL, code: LOCAL_CODE });
    expect(await confirm.json()).toEqual({ ok: true, next: '/login?confirmed=1' });
    expect(b.jar.size).toBe(0);

    const login = await b.send('/login?confirmed=1');
    expect(await login.text()).toContain('確認が完了しました');
    const signedIn = await b.post('/auth/login', { email: EMAIL, password: PASSWORD });
    expect(await signedIn.json()).toEqual({ ok: true, next: '/' });
    expect((await b.send('/news')).status).toBe(200);
  });

  it('shows a wrong code and lets the user retry with the same page state', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    const wrong = await b.post('/auth/confirm', {
      email: EMAIL,
      code: '123456',
      password: PASSWORD,
    });
    expect(wrong.status).toBe(400);
    const retry = await b.post('/auth/confirm', {
      email: EMAIL,
      code: LOCAL_CODE,
      password: PASSWORD,
    });
    expect(await retry.json()).toEqual({ ok: true, next: '/' });
  });

  it('answers sign-up for an already registered email like a new one', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    await b.post('/auth/confirm', { email: EMAIL, code: LOCAL_CODE });
    const again = await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      ok: true,
      next: '/signup/confirm?email=fan%40example.com',
    });
  });
});

describe('password reset flow', () => {
  it('requests a code, sets a new password and signs in with it', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    await b.post('/auth/confirm', { email: EMAIL, code: LOCAL_CODE });

    const forgot = await b.post('/auth/forgot', { email: EMAIL });
    expect(await forgot.json()).toEqual({
      ok: true,
      next: '/reset-password?email=fan%40example.com',
    });
    const reset = await b.post('/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: NEW_PASSWORD,
    });
    expect(await reset.json()).toEqual({ ok: true, next: '/login?reset=1' });

    const old = await b.post('/auth/login', { email: EMAIL, password: PASSWORD });
    expect(old.status).toBe(401);
    const fresh = await b.post('/auth/login', { email: EMAIL, password: NEW_PASSWORD });
    expect(await fresh.json()).toEqual({ ok: true, next: '/' });
  });

  it('rejects a wrong or unrequested code', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    await b.post('/auth/confirm', { email: EMAIL, code: LOCAL_CODE });
    const noRequest = await b.post('/auth/reset', {
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: NEW_PASSWORD,
    });
    expect(noRequest.status).toBe(400);
    await b.post('/auth/forgot', { email: EMAIL });
    const wrong = await b.post('/auth/reset', {
      email: EMAIL,
      code: '111111',
      newPassword: NEW_PASSWORD,
    });
    expect(wrong.status).toBe(400);
  });
});

describe('Google login flow', () => {
  it('signs in through start and callback, and a denied callback returns to the login page', async () => {
    const b = browser();
    const start = await b.send('/auth/google');
    expect(start.status).toBe(302);
    const callback = await b.send(start.headers.get('location') ?? '');
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/');
    const top = await b.send('/news');
    expect(await top.text()).toContain('local-google@example.com');

    const other = browser();
    await other.send('/auth/google');
    const denied = await other.send('/auth/callback?error=access_denied&state=x');
    expect(denied.headers.get('location')).toBe('/login?error=google_denied');
    const page = await other.send('/login?error=google_denied');
    expect(await page.text()).toContain('Google でのログインができませんでした');
    expect((await other.send('/')).status).toBe(302);
  });
});

describe('logs', () => {
  it('contain no passwords, codes, emails or tokens across a full session', async () => {
    const b = browser();
    await b.post('/auth/signup', { email: EMAIL, password: PASSWORD });
    await b.post('/auth/confirm', { email: EMAIL, code: LOCAL_CODE, password: PASSWORD });
    const tokens = [...b.jar.values()];
    await b.send('/');
    await b.post('/auth/forgot', { email: EMAIL });
    await b.post('/auth/reset', { email: EMAIL, code: LOCAL_CODE, newPassword: NEW_PASSWORD });
    await b.post('/auth/logout', {});
    const output = b.logs();
    expect(tokens.length).toBe(3);
    for (const secret of [PASSWORD, NEW_PASSWORD, LOCAL_CODE, EMAIL, ...tokens]) {
      expect(output).not.toContain(secret);
    }
  });
});
