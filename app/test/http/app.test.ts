import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { AppConfig } from '../../src/config/schema.js';
import type { FeatureModule } from '../../src/http/feature-module.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'info',
  aws: undefined,
};

function setup(modules: readonly FeatureModule[] = []) {
  const lines: string[] = [];
  const logger = createLogger(config, { write: (s: string) => void lines.push(s) });
  const app = createApp({
    config,
    logger,
    services: createServiceRegistry({ config, logger }),
    gate: async (_c, next) => next(),
    modules,
  });
  return { app, logs: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

describe('foundation routes', () => {
  it('GET / returns the top page with the unofficial notice', async () => {
    const { app } = setup();
    const res = await app.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('非公式');
    expect(body).toContain('<h1>');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('GET /healthz returns ok', async () => {
    const { app } = setup();
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});

describe('error handling', () => {
  it('returns 404 for unknown routes', async () => {
    const { app } = setup();
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('returns 500 without internals and logs the error', async () => {
    const { app, logs } = setup([
      {
        name: 'boom',
        register: (a) =>
          a.get('/boom', () => {
            throw new Error('db password is hunter2');
          }),
      },
    ]);
    const res = await app.request('/boom', { headers: { 'x-amzn-request-id': 'req-1' } });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'internal_error', requestId: 'req-1' });
    expect(text).not.toContain('hunter2');
    const err = logs().find((l) => l.level === 'error')!;
    expect(err).toMatchObject({
      requestId: 'req-1',
      errorName: 'Error',
      errorMessage: 'db password is hunter2',
    });
    expect(err.stack).toBeTypeOf('string');
  });
});

describe('request log', () => {
  it('records method, path without query, status, duration, stage and mode', async () => {
    const { app, logs } = setup();
    await app.request('/healthz?token=abc');
    const line = logs().find((l) => l.msg === 'request')!;
    expect(line).toMatchObject({
      method: 'GET',
      path: '/healthz',
      status: 200,
      stage: 'dev',
      mode: 'local',
    });
    expect(line.requestId).toBeTypeOf('string');
    expect(line.durationMs).toBeTypeOf('number');
    expect(line.time).toBeTypeOf('string');
  });

  it('logs 5xx requests too', async () => {
    const { app, logs } = setup([
      {
        name: 'b',
        register: (a) =>
          a.get('/b', () => {
            throw new Error('x');
          }),
      },
    ]);
    await app.request('/b');
    expect(logs().find((l) => l.msg === 'request')).toMatchObject({ status: 500 });
  });
});

describe('feature modules', () => {
  it('adds routes from modules and gives them services', async () => {
    const { app } = setup([
      {
        name: 'dummy',
        register: (a, services) => a.get('/dummy', (c) => c.text(typeof services.resolve)),
      },
    ]);
    const res = await app.request('/dummy');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('function');
  });

  it('rejects duplicate module names', () => {
    const m: FeatureModule = { name: 'same', register: () => undefined };
    expect(() => setup([m, m])).toThrow(/Duplicate feature module name: same/);
  });

  it('does not let modules override foundation routes', async () => {
    const { app } = setup([
      { name: 'evil', register: (a) => a.get('/healthz', (c) => c.text('hijacked')) },
    ]);
    const res = await app.request('/healthz');
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
