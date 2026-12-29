import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/index.js';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import { createChat } from '../../src/chatbot/index.js';
import { usageLimiterDefinition } from '../../src/chatbot/limiter.js';
import type { AdmitResult } from '../../src/chatbot/limiter.js';
import { modelGatewayDefinition } from '../../src/chatbot/model-gateway.js';
import type { ModelChunk } from '../../src/chatbot/model-gateway.js';
import { chatSettingsDefinition } from '../../src/chatbot/settings.js';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import type { AppConfig } from '../../src/config/schema.js';
import type { FeedSnapshot } from '../../src/feed/index.js';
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
const AT = '2026-05-10T01:00:00Z';
const okSource = (source: 'news' | 'schedule') => ({
  source,
  status: 'ok' as const,
  lastAttemptAt: AT,
  lastSuccessAt: AT,
  consecutiveFailures: 0,
  nextAttemptAt: undefined,
});
const snapshot: FeedSnapshot = {
  mode: 'enabled',
  items: [
    {
      url: 'https://equal-love.jp/news/detail/0001',
      title: 'タイトル',
      date: '2026-05-09',
      category: 'メディア',
      source: 'news',
      firstSeenAt: AT,
      lastSeenAt: AT,
    },
  ],
  sources: [okSource('news'), okSource('schedule')],
};
const DIGEST = 'a'.repeat(64);
const JSON_HEADERS = { 'content-type': 'application/json', 'x-amz-content-sha256': DIGEST };

function setup(options: { enabled?: boolean; admit?: AdmitResult } = {}) {
  const logger = createLogger(config, { write: () => undefined });
  const base = createServiceRegistry({ config, logger });
  const stream = vi.fn(async function* (): AsyncGenerator<ModelChunk> {
    yield { kind: 'text', text: 'こんにちは' };
    yield { kind: 'end', stop: 'complete', usage: undefined };
  });
  const fakes = new Map<unknown, unknown>([
    [
      chatSettingsDefinition,
      {
        read: async () => ({
          enabled: options.enabled ?? true,
          limits: { ...DEFAULT_CHAT_LIMITS, maxQuestionChars: 123 },
        }),
      },
    ],
    [usageLimiterDefinition, { admit: async () => options.admit ?? { kind: 'admitted' } }],
    [feedStoreDefinition, { readSnapshot: async () => snapshot }],
    [modelGatewayDefinition, { stream }],
  ]);
  const services: ServiceRegistry = {
    resolve: <T>(definition: Parameters<ServiceRegistry['resolve']>[0]) =>
      (fakes.has(definition) ? fakes.get(definition) : base.resolve(definition)) as T,
  };
  const auth = createAuth({ config, logger, services });
  const app = createApp({
    config,
    logger,
    services,
    gate: auth.gate,
    modules: [auth.module, createChat({ logger }).module],
  });
  return { app, stream, provider: base.resolve(authProviderDefinition) };
}

async function cookieFor(provider: ReturnType<typeof setup>['provider']) {
  await provider.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
  await provider.confirmSignUp({ email: 'fan@example.com', code: LOCAL_CODE });
  const res = await provider.signIn({ email: 'fan@example.com', password: 'Abcdefgh12' });
  if (!res.ok) throw new Error('sign in failed');
  const { idToken, accessToken, refreshToken } = res.value;
  return `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}`;
}

const post = (cookie: string, body: unknown, headers: Record<string, string> = JSON_HEADERS) => ({
  method: 'POST',
  headers: { ...headers, cookie },
  body: JSON.stringify(body),
});

describe('chat routes', () => {
  it('serves the page with settings applied and no-store', async () => {
    const { app, provider } = setup();
    const res = await app.request('/chat', { headers: { cookie: await cookieFor(provider) } });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('/chat/client.js');
    expect(html).toContain('maxlength="123"');
  });

  it('shows the disabled page when the feature is off', async () => {
    const { app, provider } = setup({ enabled: false });
    const res = await app.request('/chat', { headers: { cookie: await cookieFor(provider) } });
    expect(await res.text()).not.toContain('<form');
  });

  it('serves the client script behind the gate', async () => {
    const { app, provider } = setup();
    const anon = await app.request('/chat/client.js', { redirect: 'manual' });
    expect(anon.status).not.toBe(200);
    const res = await app.request('/chat/client.js', {
      headers: { cookie: await cookieFor(provider) },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/javascript');
  });

  it('rejects an unauthenticated POST with 401', async () => {
    const { app } = setup();
    const res = await app.request('/chat/messages', post('', { question: 'hi' }));
    expect(res.status).toBe(401);
  });

  it('returns 403 JSON when the required headers are missing', async () => {
    const { app, provider, stream } = setup();
    const res = await app.request(
      '/chat/messages',
      post(await cookieFor(provider), { question: 'hi' }, { 'content-type': 'application/json' }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(((await res.json()) as { error: { kind: string } }).error.kind).toBe('forbidden');
    expect(stream).not.toHaveBeenCalled();
  });

  it('returns a JSON rejection before acceptance (400)', async () => {
    const { app, provider } = setup();
    const res = await app.request(
      '/chat/messages',
      post(await cookieFor(provider), { question: ' ' }),
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 400 for a non-JSON body', async () => {
    const { app, provider } = setup();
    const res = await app.request('/chat/messages', {
      method: 'POST',
      headers: { ...JSON_HEADERS, cookie: await cookieFor(provider) },
      body: '{oops',
    });
    expect(res.status).toBe(400);
  });

  it('returns 429 with Retry-After when limited', async () => {
    const { app, provider } = setup({
      admit: { kind: 'user_limited', scope: 'hour', retryAfterSeconds: 90 },
    });
    const res = await app.request(
      '/chat/messages',
      post(await cookieFor(provider), { question: 'hi' }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('90');
  });

  it('returns 503 when disabled', async () => {
    const { app, provider } = setup({ enabled: false });
    const res = await app.request(
      '/chat/messages',
      post(await cookieFor(provider), { question: 'hi' }),
    );
    expect(res.status).toBe(503);
  });

  it('streams NDJSON events (delta then done) after acceptance', async () => {
    const { app, provider } = setup();
    const res = await app.request(
      '/chat/messages',
      post(await cookieFor(provider), { question: 'hi' }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(text.endsWith('\n')).toBe(true);
    const events = text
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { type: string });
    expect(events.map((e) => e.type)).toEqual(['delta', 'done']);
    expect(events[0]).toEqual({ type: 'delta', text: 'こんにちは' });
  });
});
