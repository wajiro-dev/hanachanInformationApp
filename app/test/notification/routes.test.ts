import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv, CurrentUser } from '../../src/http/feature-module.js';
import { createMemoryNotificationStore } from '../../src/notification/memory-store.js';
import { createNotificationModule } from '../../src/notification/routes.js';
import {
  notificationStoreDefinition,
  type NotificationStore,
} from '../../src/notification/store.js';
import { createUnsubscribeTokens } from '../../src/notification/unsubscribe-token.js';
import type { ServiceDefinition, ServiceRegistry } from '../../src/services/registry.js';
import { secretProviderDefinition, type SecretProvider } from '../../src/services/secrets.js';

const secrets: SecretProvider = { getSecret: () => Promise.resolve('s3cret') };
const NOW = new Date('2026-12-13T00:00:00.000Z');

function setup(options: { store?: NotificationStore; user?: CurrentUser | null } = {}) {
  const store = options.store ?? createMemoryNotificationStore();
  let current: CurrentUser | undefined =
    options.user === null ? undefined : (options.user ?? { id: 'u1', email: 'u1@example.com' });
  const logger = { info: vi.fn(), warn: vi.fn() };
  const services: ServiceRegistry = {
    resolve: <T>(definition: ServiceDefinition<T>): T => {
      if (definition === (notificationStoreDefinition as unknown)) return store as T;
      if (definition === (secretProviderDefinition as unknown)) return secrets as T;
      throw new Error(`unexpected service ${definition.name}`);
    },
  };
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('user', current);
    await next();
  });
  app.get('/auth/assets/client.js', (c) => c.text('auth'));
  createNotificationModule({ logger, now: () => NOW }).register(app, services);
  app.get('/news', (c) => c.html('<p>news page</p>'));
  app.get('/data', (c) => c.json({ ok: true }));
  return {
    app,
    store,
    logger,
    tokens: createUnsubscribeTokens(secrets),
    login: (user: CurrentUser | undefined) => {
      current = user;
    },
  };
}

const HTML = { accept: 'text/html' };
const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-amz-content-sha256': createHash('sha256').update(text).digest('hex'),
      ...headers,
    },
    body: text,
  });
};

describe('first-access registration', () => {
  it('registers ON and redirects once to the welcome page', async () => {
    const { app, store } = setup();
    const first = await app.request('/news', { headers: HTML });
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe('/notifications?welcome=1');
    expect(await store.get('u1')).toMatchObject({ enabled: true, email: 'u1@example.com' });

    const welcome = await app.request('/notifications?welcome=1', { headers: HTML });
    expect(welcome.status).toBe(200);
    expect(await welcome.text()).toContain('ON で登録しました');

    const second = await app.request('/news', { headers: HTML });
    expect(second.status).toBe(200);
    expect(await second.text()).toContain('news page');
  });

  it('does not register on non-page requests or excluded paths', async () => {
    const { app, store } = setup();
    expect((await app.request('/data')).status).toBe(200);
    expect((await app.request('/auth/assets/client.js', { headers: HTML })).status).toBe(200);
    expect((await app.request('/notifications/client.js', { headers: HTML })).status).toBe(200);
    expect((await app.request('/unsubscribe?token=x', { headers: HTML })).status).toBe(200);
    expect(await store.get('u1')).toBeUndefined();
  });

  it('keeps showing the page when registration fails', async () => {
    const store = createMemoryNotificationStore();
    vi.spyOn(store, 'createIfAbsent').mockRejectedValue(new Error('dynamo down'));
    const { app, logger } = setup({ store });
    const res = await app.request('/news', { headers: HTML });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('news page');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('does nothing for anonymous visitors', async () => {
    const { app, store } = setup({ user: null });
    expect((await app.request('/news', { headers: HTML })).status).toBe(200);
    expect(await store.get('u1')).toBeUndefined();
  });
});

describe('settings', () => {
  it('shows the current state with no-store caching', async () => {
    const { app } = setup();
    await app.request('/news', { headers: HTML });
    const res = await app.request('/notifications', { headers: HTML });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('通知は ON です。');
  });

  it('serves the client script', async () => {
    const { app } = setup();
    const res = await app.request('/notifications/client.js');
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(await res.text()).toContain('x-amz-content-sha256');
  });

  it('switches the setting and reflects it', async () => {
    const { app, store } = setup();
    await app.request('/news', { headers: HTML });
    const off = await app.request(postJson('/notifications/settings', { enabled: false }));
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ ok: true, enabled: false });
    expect((await store.get('u1'))?.enabled).toBe(false);
    expect(await (await app.request('/notifications', { headers: HTML })).text()).toContain(
      '通知は OFF です。',
    );
    await app.request(postJson('/notifications/settings', { enabled: true }));
    expect((await store.get('u1'))?.enabled).toBe(true);
  });

  it('registers on the fly when the first request is a settings change', async () => {
    const { app, store } = setup();
    const res = await app.request(postJson('/notifications/settings', { enabled: false }));
    expect(res.status).toBe(200);
    expect((await store.get('u1'))?.enabled).toBe(false);
  });

  it('leaves the setting unchanged and fails when saving fails', async () => {
    const store = createMemoryNotificationStore();
    const { app } = setup({ store });
    await app.request('/news', { headers: HTML });
    vi.spyOn(store, 'setEnabled').mockRejectedValue(new Error('dynamo down'));
    const res = await app.request(postJson('/notifications/settings', { enabled: false }));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(false);
    expect((await store.get('u1'))?.enabled).toBe(true);
  });

  it('only changes the logged-in user, ignoring any user id in the request', async () => {
    const { app, store } = setup();
    await app.request('/news', { headers: HTML });
    await store.createIfAbsent({
      userId: 'u2',
      email: 'u2@example.com',
      enabled: true,
      enabledSince: NOW.toISOString(),
      deliverability: 'ok',
      updatedAt: NOW.toISOString(),
    });
    await app.request(postJson('/notifications/settings', { enabled: false, userId: 'u2' }));
    expect((await store.get('u1'))?.enabled).toBe(false);
    expect((await store.get('u2'))?.enabled).toBe(true);
  });

  it('rejects bad bodies and requests without JSON or the digest header', async () => {
    const { app, store } = setup();
    await app.request('/news', { headers: HTML });
    expect((await app.request(postJson('/notifications/settings', { enabled: 'no' }))).status).toBe(
      400,
    );
    const noDigest = new Request('http://localhost/notifications/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"enabled":false}',
    });
    expect((await app.request(noDigest)).status).toBe(403);
    const form = new Request('http://localhost/notifications/settings', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-amz-content-sha256': 'a'.repeat(64),
      },
      body: 'enabled=false',
    });
    expect((await app.request(form)).status).toBe(403);
    expect((await store.get('u1'))?.enabled).toBe(true);
  });
});

describe('unsubscribe', () => {
  async function withSubscriber() {
    const ctx = setup({ user: null });
    for (const id of ['u1', 'u2'])
      await ctx.store.createIfAbsent({
        userId: id,
        email: `${id}@example.com`,
        enabled: true,
        enabledSince: NOW.toISOString(),
        deliverability: 'ok',
        updatedAt: NOW.toISOString(),
      });
    return ctx;
  }

  it('shows a confirmation on GET without changing the state, even without login', async () => {
    const { app, store, tokens } = await withSubscriber();
    const token = await tokens.sign('u1');
    const res = await app.request(`/unsubscribe?token=${encodeURIComponent(token)}`, {
      headers: HTML,
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-unsubscribe-confirm');
    expect(html).toContain('noindex');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect((await store.get('u1'))?.enabled).toBe(true);
  });

  it('turns notifications OFF on POST for the token owner only', async () => {
    const { app, store, tokens } = await withSubscriber();
    const res = await app.request(postJson('/unsubscribe', { token: await tokens.sign('u1') }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await store.get('u1'))?.enabled).toBe(false);
    expect((await store.get('u2'))?.enabled).toBe(true);
  });

  it('shows the invalid page and changes nothing for bad tokens', async () => {
    const { app, store, tokens } = await withSubscriber();
    const good = await tokens.sign('u1');
    for (const token of ['', 'garbage', `${good}x`]) {
      const page = await app.request(`/unsubscribe?token=${encodeURIComponent(token)}`, {
        headers: HTML,
      });
      expect(await page.text()).toContain('リンクが無効');
      const post = await app.request(postJson('/unsubscribe', { token }));
      expect(post.status).toBe(400);
    }
    expect((await app.request('/unsubscribe', { headers: HTML })).status).toBe(200);
    expect((await store.get('u1'))?.enabled).toBe(true);
  });

  it('rejects a POST without the digest header', async () => {
    const { app, store, tokens } = await withSubscriber();
    const req = new Request('http://localhost/unsubscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: await tokens.sign('u1') }),
    });
    expect((await app.request(req)).status).toBe(403);
    expect((await store.get('u1'))?.enabled).toBe(true);
  });

  it('does not log the token', async () => {
    const { app, logger, tokens } = await withSubscriber();
    const token = await tokens.sign('u1');
    await app.request(postJson('/unsubscribe', { token }));
    expect(JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls])).not.toContain(
      token,
    );
  });
});
