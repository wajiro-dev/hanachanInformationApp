import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/index.js';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createFeedModule } from '../../src/feed/index.js';
import { feedStoreDefinition } from '../../src/feed/reader.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry, type ServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'error',
  aws: undefined,
};

function setup(options: { failingReader?: boolean } = {}) {
  const lines: string[] = [];
  const logger = createLogger(
    { ...config, logLevel: 'debug' },
    { write: (s: string) => void lines.push(s) },
  );
  const base = createServiceRegistry({ config, logger });
  const services: ServiceRegistry = options.failingReader
    ? {
        resolve: <T>(definition: Parameters<ServiceRegistry['resolve']>[0]) =>
          (definition === (feedStoreDefinition as unknown)
            ? { readSnapshot: () => Promise.reject(new Error('boom')) }
            : base.resolve(definition)) as T,
      }
    : base;
  const auth = createAuth({ config, logger, services });
  const app = createApp({
    config,
    logger,
    services,
    gate: auth.gate,
    modules: [auth.module, createFeedModule({ logger })],
  });
  return { app, provider: base.resolve(authProviderDefinition), logs: () => lines.join('\n') };
}

async function cookieFor(provider: ReturnType<typeof setup>['provider']) {
  await provider.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
  await provider.confirmSignUp({ email: 'fan@example.com', code: LOCAL_CODE });
  const res = await provider.signIn({ email: 'fan@example.com', password: 'Abcdefgh12' });
  if (!res.ok) throw new Error('sign in failed');
  const { idToken, accessToken, refreshToken } = res.value;
  return `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}`;
}

describe('feed routes with a session', () => {
  it('redirects / to /news with 302', async () => {
    const { app, provider } = setup();
    const res = await app.request('/', { headers: { cookie: await cookieFor(provider) } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/news');
  });

  it('shows the news list and a link to the schedule', async () => {
    const { app, provider } = setup();
    const res = await app.request('/news', { headers: { cookie: await cookieFor(provider) } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('ニュースのタイトルがここに入ります');
    expect(body).toContain('非公式');
    expect(body).toContain('最終取得');
    expect(body).toContain('href="/schedule"');
  });

  it('shows the schedule list, the month notice and a link to news', async () => {
    const { app, provider } = setup();
    const res = await app.request('/schedule', { headers: { cookie: await cookieFor(provider) } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('今日の予定のタイトルがここに入ります');
    expect(body).toContain('当月分のみ');
    expect(body).toContain('href="/news"');
  });

  it('answers 200 with an error section when reading fails, and logs it', async () => {
    const { app, provider, logs } = setup({ failingReader: true });
    const cookie = await cookieFor(provider);
    for (const path of ['/news', '/schedule']) {
      const res = await app.request(path, { headers: { cookie } });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('表示できません');
    }
    expect(logs()).toContain('feed.read.failed');
  });

  it('leaves /healthz untouched', async () => {
    const { app } = setup();
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});

describe('feed routes without a session', () => {
  it('lets the auth gate redirect to the login page', async () => {
    const { app } = setup();
    for (const path of ['/', '/news', '/schedule']) {
      const res = await app.request(path, { headers: { accept: 'text/html' } });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/login');
    }
  });
});

describe('read-only dependency (4.1)', () => {
  it('routes.ts and index.ts do not import the collector or its libraries', () => {
    for (const file of ['routes.ts', 'index.ts']) {
      const source = readFileSync(new URL(`../../src/feed/${file}`, import.meta.url), 'utf8');
      expect(source).not.toMatch(/collector|http-fetcher|handler|cheerio|robots-parser/);
    }
  });
});
