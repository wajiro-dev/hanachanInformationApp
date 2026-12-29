import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import { usageLimiterDefinition } from '../../src/chatbot/limiter.js';
import type { UsageLimiter } from '../../src/chatbot/limiter.js';
import { createMemoryUsageLimiter } from '../../src/chatbot/memory-limiter.js';
import { createLocalModelGateway } from '../../src/chatbot/local-gateway.js';
import { modelGatewayDefinition } from '../../src/chatbot/model-gateway.js';
import type { ModelChunk, ModelGateway } from '../../src/chatbot/model-gateway.js';
import { chatSettingsDefinition } from '../../src/chatbot/settings.js';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import type { ChatLimits } from '../../src/chatbot/types.js';
import { composeApp } from '../../src/compose.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry, type ServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'info',
  aws: undefined,
};
const html = { accept: 'text/html' };
const QUESTION = 'ひみつの質問文ZZZ-12345';

interface SetupOptions {
  readonly enabled?: boolean;
  readonly limits?: Partial<ChatLimits>;
  readonly gateway?: ModelGateway;
}

function setup(options: SetupOptions = {}) {
  const logs: string[] = [];
  const logger = createLogger(config, { write: (line: string) => void logs.push(line) });
  const base = createServiceRegistry({ config, logger });

  const localGateway = createLocalModelGateway();
  const gatewayStream = vi.fn((...args: Parameters<ModelGateway['stream']>) =>
    (options.gateway ?? localGateway).stream(...args),
  );
  const gateway: ModelGateway = { stream: gatewayStream };

  const memory = createMemoryUsageLimiter();
  const writes: { userId: string; now: Date }[] = [];
  const limiter: UsageLimiter = {
    admit: async (userId, now, limits) => {
      writes.push({ userId, now });
      return memory.admit(userId, now, limits);
    },
  };

  const fakes = new Map<unknown, unknown>([
    [
      chatSettingsDefinition,
      {
        read: async () => ({
          enabled: options.enabled ?? true,
          limits: { ...DEFAULT_CHAT_LIMITS, ...options.limits },
        }),
      },
    ],
    [usageLimiterDefinition, limiter],
    [modelGatewayDefinition, gateway],
  ]);
  const services: ServiceRegistry = {
    resolve: <T>(definition: Parameters<ServiceRegistry['resolve']>[0]) =>
      (fakes.has(definition) ? fakes.get(definition) : base.resolve(definition)) as T,
  };
  const app = composeApp({ config, logger, services });
  const provider = services.resolve(authProviderDefinition);
  const login = async (email: string) => {
    await provider.signUp({ email, password: 'Abcdefgh12' });
    await provider.confirmSignUp({ email, code: LOCAL_CODE });
    const res = await provider.signIn({ email, password: 'Abcdefgh12' });
    if (!res.ok) throw new Error('sign in failed');
    const { idToken, accessToken, refreshToken } = res.value;
    return `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}`;
  };
  const send = (cookie: string | undefined, question: string = QUESTION) => {
    const body = JSON.stringify({ question });
    return app.request('/chat/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-amz-content-sha256': createHash('sha256').update(body).digest('hex'),
        ...(cookie === undefined ? {} : { cookie }),
      },
      body,
    });
  };
  return { app, login, send, gatewayStream, writes, logs };
}

async function readEvents(res: Response): Promise<Record<string, unknown>[]> {
  const text = await res.text();
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('chat (composed app, local mode)', () => {
  it('redirects guests to the login page and answers 401 to a guest POST', async () => {
    const { app, send, gatewayStream, writes } = setup();
    const page = await app.request('/chat', { headers: html });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/login');
    expect((await send(undefined)).status).toBe(401);
    expect(gatewayStream).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('answers 503 without calling the model when disabled', async () => {
    const { login, send, gatewayStream, writes } = setup({ enabled: false });
    const res = await send(await login('off@example.com'));
    expect(res.status).toBe(503);
    expect(gatewayStream).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('streams deltas followed by one done event with sources and data-as-of', async () => {
    const { login, send, gatewayStream } = setup();
    const res = await send(await login('ok@example.com'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const events = await readEvents(res);
    const types = events.map((e) => e['type']);
    expect(types.filter((t) => t === 'delta').length).toBeGreaterThan(1);
    expect(types.filter((t) => t === 'done')).toHaveLength(1);
    expect(types.at(-1)).toBe('done');
    const done = events.at(-1) as {
      sources: { title: string; url: string; date: string }[];
      dataAsOf: { news?: string; schedule?: string };
    };
    expect(done.sources.length).toBeGreaterThan(0);
    expect(done.sources[0]?.url).toMatch(/^https:\/\//);
    expect(Object.keys(done.dataAsOf).length).toBeGreaterThan(0);
    expect(gatewayStream).toHaveBeenCalledTimes(1);
  });

  it('answers 429 with Retry-After once the limit is reached, without calling the model', async () => {
    const { login, send, gatewayStream } = setup({ limits: { perUserPerHour: 1 } });
    const cookie = await login('limit@example.com');
    expect((await send(cookie)).status).toBe(200);
    expect(gatewayStream).toHaveBeenCalledTimes(1);
    const limited = await send(cookie);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(gatewayStream).toHaveBeenCalledTimes(1);
    // 別のユーザーの枠は影響を受けない
    expect((await send(await login('other@example.com'))).status).toBe(200);
  });

  it('answers 429 when the global daily limit is reached', async () => {
    const { login, send, gatewayStream } = setup({ limits: { globalPerDay: 1 } });
    expect((await send(await login('g1@example.com'))).status).toBe(200);
    const limited = await send(await login('g2@example.com'));
    expect(limited.status).toBe(429);
    expect(gatewayStream).toHaveBeenCalledTimes(1);
  });

  it('ends with a blocked error event when the guardrail intervenes mid-answer', async () => {
    const gateway: ModelGateway = {
      async *stream(): AsyncGenerator<ModelChunk> {
        yield { kind: 'text', text: '途中まで' };
        yield { kind: 'end', stop: 'blocked', usage: undefined };
      },
    };
    const { login, send } = setup({ gateway });
    const res = await send(await login('block@example.com'));
    expect(res.status).toBe(200);
    const events = await readEvents(res);
    expect(events.map((e) => e['type'])).toEqual(['delta', 'error']);
    expect(events[1]).toMatchObject({ type: 'error', kind: 'blocked' });
  });

  it('ends with a failed error event when the model fails mid-answer, without leaking the error text', async () => {
    const gateway: ModelGateway = {
      async *stream(): AsyncGenerator<ModelChunk> {
        yield { kind: 'text', text: '途中まで' };
        throw new Error('SECRET-MODEL-ERROR-DETAIL');
      },
    };
    const { login, send, logs } = setup({ gateway });
    const res = await send(await login('fail@example.com'));
    const body = await res.clone().text();
    const events = await readEvents(res);
    expect(events.map((e) => e['type'])).toEqual(['delta', 'error']);
    expect(events[1]).toMatchObject({ type: 'error', kind: 'failed' });
    expect(body).not.toContain('SECRET-MODEL-ERROR-DETAIL');
    expect(logs.join('')).not.toContain('SECRET-MODEL-ERROR-DETAIL');
  });

  it('stores nothing: only limiter counters are written and no question or answer reaches the logs', async () => {
    const { login, send, writes, logs } = setup();
    const res = await send(await login('nostore@example.com'));
    const body = await res.text();
    expect(body).toContain('delta');
    // 書き込みは利用制限の受付(カウンター)だけで、その引数に質問・回答は含まれない
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0] ?? {}).sort()).toEqual(['now', 'userId']);
    const logged = logs.join('');
    expect(logged).toContain('chat.request.finished');
    expect(logged).not.toContain(QUESTION);
    expect(logged).not.toContain('ローカル用の固定応答');
  });

  it('keeps persistence out of the chat service module graph', () => {
    const dir = fileURLToPath(new URL('../../src/chatbot/', import.meta.url));
    const read = (name: string) => readFileSync(`${dir}${name}`, 'utf8');
    const importsOf = (source: string) =>
      [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '');
    const service = importsOf(read('service.ts'));
    const forbidden = /dynamo|node:fs|aws-sdk|\/db|\/store|persist/i;
    expect(service.filter((spec) => forbidden.test(spec))).toEqual([]);
    expect(read('service.ts')).not.toMatch(/writeFile|PutCommand|UpdateCommand|localStorage/);
  });
});
