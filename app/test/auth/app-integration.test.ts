import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth, getCurrentUser } from '../../src/auth/index.js';
import { createFeedModule } from '../../src/feed/index.js';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import type { AppConfig } from '../../src/config/schema.js';
import type { FeatureModule } from '../../src/http/feature-module.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'error',
  aws: undefined,
};

const feed: FeatureModule = {
  name: 'downstream',
  register(app) {
    app.get('/feed', (c) => c.json({ viewer: getCurrentUser(c) }));
    app.post('/feed/items', (c) => c.json({ created: true }));
  },
};

function setup() {
  const logger = createLogger(config);
  const services = createServiceRegistry({ config, logger });
  const auth = createAuth({ config, logger, services });
  const app = createApp({
    config,
    logger,
    services,
    gate: auth.gate,
    modules: [auth.module, createFeedModule({ logger }), feed],
  });
  const provider = services.resolve(authProviderDefinition);
  return { app, provider };
}

async function session(provider: ReturnType<typeof setup>['provider']) {
  await provider.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
  await provider.confirmSignUp({ email: 'fan@example.com', code: LOCAL_CODE });
  const res = await provider.signIn({ email: 'fan@example.com', password: 'Abcdefgh12' });
  if (!res.ok) throw new Error('sign in failed');
  const { idToken, accessToken, refreshToken } = res.value;
  return `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}`;
}

const html = { accept: 'text/html' };

describe('every route is protected by default', () => {
  it('redirects the top page and a downstream page for guests', async () => {
    const { app } = setup();
    for (const path of ['/', '/feed']) {
      const res = await app.request(path, { headers: html });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/login');
    }
  });

  it('answers non-page requests to downstream routes with 401 and does not run them', async () => {
    const { app } = setup();
    const get = await app.request('/feed', { headers: { accept: 'application/json' } });
    expect(get.status).toBe(401);
    expect(await get.json()).toEqual({ error: 'unauthenticated' });
    const post = await app.request('/feed/items', { method: 'POST', body: '{}' });
    expect(post.status).toBe(401);
    expect(await post.text()).not.toContain('created');
  });

  it('keeps the public routes open', async () => {
    const { app } = setup();
    expect((await app.request('/healthz')).status).toBe(200);
    expect((await app.request('/login')).status).toBe(200);
    expect((await app.request('/privacy')).status).toBe(200);
    expect((await app.request('/auth/assets/client.js')).status).toBe(200);
  });

  it('still returns 404 JSON for unknown public paths', async () => {
    const { app } = setup();
    const res = await app.request('/auth/unknown');
    expect(res.status).toBe(404);
  });
});

describe('with a session', () => {
  it('passes the top page and downstream routes and exposes the user', async () => {
    const { app, provider } = setup();
    const cookie = await session(provider);
    expect((await app.request('/news', { headers: { cookie } })).status).toBe(200);
    const res = await app.request('/feed', { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { viewer: { id: string; email: string } };
    expect(body.viewer.email).toBe('fan@example.com');
    expect(body.viewer.id).toMatch(/[0-9a-f-]{36}/);
    const post = await app.request('/feed/items', {
      method: 'POST',
      body: '{}',
      headers: { cookie },
    });
    expect(post.status).toBe(200);
  });

  it('logs the request without cookies or tokens', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      { ...config, logLevel: 'debug' },
      { write: (s: string) => void lines.push(s) },
    );
    const services = createServiceRegistry({ config, logger });
    const auth = createAuth({ config, logger, services });
    const app = createApp({
      config,
      logger,
      services,
      gate: auth.gate,
      modules: [auth.module, createFeedModule({ logger })],
    });
    const provider = services.resolve(authProviderDefinition);
    const cookie = await session(provider);
    await app.request('/news', { headers: { cookie } });
    expect(lines.join('\n')).not.toContain(cookie.split('; ')[0]?.split('=')[1] ?? 'unreachable');
  });
});

describe('getCurrentUser', () => {
  it('throws on a route where no user was established', async () => {
    const logger = createLogger(config, { write: () => undefined });
    const services = createServiceRegistry({ config, logger });
    const app = createApp({
      config,
      logger,
      services,
      gate: async (_c, next) => next(),
      modules: [
        { name: 'open', register: (a) => a.get('/open', (c) => c.json(getCurrentUser(c))) },
      ],
    });
    const res = await app.request('/open');
    expect(res.status).toBe(500);
  });
});

describe('account bar and logout', () => {
  it('shows the account bar on the top page and logs out end to end', async () => {
    const { app, provider } = setup();
    const cookie = await session(provider);
    const top = await app.request('/news', { headers: { cookie } });
    const page = await top.text();
    expect(page).toContain('ログイン中');
    expect(page).not.toContain('fan@example.com');
    expect(page).toContain('data-auth-logout');

    const out = await app.request('/auth/logout', {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json', cookie },
      body: '{}',
    });
    expect(await out.json()).toEqual({ ok: true, next: '/login' });
    const after = await app.request('/', { headers: { accept: 'text/html', cookie } });
    expect(after.status).toBe(302);
    expect(after.headers.get('location')).toBe('/login');
  });
});
