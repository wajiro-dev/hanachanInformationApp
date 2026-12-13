import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import { composeApp } from '../../src/compose.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { notificationStoreDefinition } from '../../src/notification/store.js';
import { createUnsubscribeTokens } from '../../src/notification/unsubscribe-token.js';
import { createServiceRegistry } from '../../src/services/registry.js';
import { createLocalSecretProvider } from '../../src/services/secrets.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'error',
  aws: undefined,
};

const html = { accept: 'text/html' };
const SECRET_ENV = 'SECRET_NOTIFICATION_UNSUBSCRIBE_SECRET';

function setup() {
  const logger = createLogger(config);
  const services = createServiceRegistry({ config, logger });
  const app = composeApp({ config, logger, services });
  const provider = services.resolve(authProviderDefinition);
  const store = services.resolve(notificationStoreDefinition);
  const tokens = createUnsubscribeTokens(createLocalSecretProvider(process.env));

  async function login(email: string): Promise<string> {
    await provider.signUp({ email, password: 'Abcdefgh12' });
    await provider.confirmSignUp({ email, code: LOCAL_CODE });
    const res = await provider.signIn({ email, password: 'Abcdefgh12' });
    if (!res.ok) throw new Error('sign in failed');
    const { idToken, accessToken, refreshToken } = res.value;
    return `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}`;
  }

  function post(path: string, body: unknown, cookie?: string) {
    const text = JSON.stringify(body);
    return app.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-amz-content-sha256': createHash('sha256').update(text).digest('hex'),
        ...(cookie === undefined ? {} : { cookie }),
      },
      body: text,
    });
  }

  const userIdOf = async (cookie: string): Promise<string> => {
    const res = await app.request('/notifications', { headers: { ...html, cookie } });
    expect([200, 302]).toContain(res.status);
    const [subscriber] = (await store.list()).filter((s) => s.email.length > 0);
    return subscriber!.userId;
  };

  return { app, store, tokens, login, post, userIdOf };
}

describe('web flow with the real gate and notification module', () => {
  const previous = process.env[SECRET_ENV];
  beforeEach(() => {
    process.env[SECRET_ENV] = 'e2e-secret';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env[SECRET_ENV];
    else process.env[SECRET_ENV] = previous;
  });

  it('registers on first access, toggles OFF and ON, and unsubscribes through the mail link', async () => {
    const { app, store, tokens, login, post } = setup();
    const cookie = await login('fan@example.com');

    const first = await app.request('/news', { headers: { ...html, cookie } });
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe('/notifications?welcome=1');
    const [created] = await store.list();
    expect(created).toMatchObject({ email: 'fan@example.com', enabled: true });
    const userId = created!.userId;

    const welcome = await app.request('/notifications?welcome=1', { headers: { ...html, cookie } });
    expect(await welcome.text()).toContain('ON で登録しました');

    const off = await post('/notifications/settings', { enabled: false }, cookie);
    expect(await off.json()).toEqual({ ok: true, enabled: false });
    expect((await store.get(userId))?.enabled).toBe(false);

    await post('/notifications/settings', { enabled: true }, cookie);
    const reenabled = await store.get(userId);
    expect(reenabled?.enabled).toBe(true);
    expect(reenabled!.enabledSince >= created!.enabledSince).toBe(true);

    // メールの配信停止リンク相当の URL。ログインなしで、確認 → 確定の順に操作する
    const token = await tokens.sign(userId);
    const link = `/unsubscribe?token=${encodeURIComponent(token)}`;
    const confirm = await app.request(link, { headers: html });
    expect(confirm.status).toBe(200);
    expect(await confirm.text()).toContain('data-unsubscribe-confirm');
    expect((await store.get(userId))?.enabled).toBe(true);

    const done = await post('/unsubscribe', { token });
    expect(done.status).toBe(200);
    expect((await store.get(userId))?.enabled).toBe(false);
  });

  it('treats an invalid token as a no-op with guidance', async () => {
    const { app, store, tokens, login, post, userIdOf } = setup();
    const cookie = await login('fan@example.com');
    const userId = await userIdOf(cookie);
    const bad = `${await tokens.sign(userId)}x`;

    const page = await app.request(`/unsubscribe?token=${encodeURIComponent(bad)}`, {
      headers: html,
    });
    expect(await page.text()).toContain('リンクが無効');
    expect((await post('/unsubscribe', { token: bad })).status).toBe(400);
    expect((await post('/unsubscribe', { token: 'garbage' })).status).toBe(400);
    expect((await store.get(userId))?.enabled).toBe(true);
  });

  it('rejects settings changes without login', async () => {
    const { app, store, post } = setup();
    const res = await post('/notifications/settings', { enabled: false });
    expect(res.status).toBe(401);
    const page = await app.request('/notifications', { headers: html });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/login');
    expect(await store.list()).toEqual([]);
  });

  it("does not change another user's setting with a different user's token or session", async () => {
    const { app, store, tokens, login, post } = setup();
    const alice = await login('alice@example.com');
    const bob = await login('bob@example.com');
    await app.request('/news', { headers: { ...html, cookie: alice } });
    await app.request('/news', { headers: { ...html, cookie: bob } });
    const byEmail = async (email: string) => (await store.list()).find((s) => s.email === email)!;
    const aliceId = (await byEmail('alice@example.com')).userId;
    const bobId = (await byEmail('bob@example.com')).userId;

    await post('/notifications/settings', { enabled: false, userId: aliceId }, bob);
    expect((await store.get(aliceId))?.enabled).toBe(true);
    expect((await store.get(bobId))?.enabled).toBe(false);

    await post('/unsubscribe', { token: await tokens.sign(aliceId) });
    expect((await store.get(aliceId))?.enabled).toBe(false);
    expect((await store.get(bobId))?.enabled).toBe(false);

    const carol = await login('carol@example.com');
    await app.request('/news', { headers: { ...html, cookie: carol } });
    const carolId = (await byEmail('carol@example.com')).userId;
    await post('/unsubscribe', { token: await tokens.sign(bobId) });
    expect((await store.get(carolId))?.enabled).toBe(true);
  });

  it('keeps a blocked subscriber blocked while the email address is unchanged', async () => {
    const { app, store, login, userIdOf } = setup();
    const cookie = await login('fan@example.com');
    const userId = await userIdOf(cookie);
    await store.setDeliverability(userId, 'blocked', new Date());
    expect((await store.get(userId))?.deliverability).toBe('blocked');
    // 同じメールアドレスのままでは、配信可否は戻らない
    await app.request('/notifications', { headers: { ...html, cookie } });
    expect((await store.get(userId))?.deliverability).toBe('blocked');
  });
});
