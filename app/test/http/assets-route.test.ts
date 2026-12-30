import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/index.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';
import { APP_CSS, APP_CSS_HREF } from '../../src/views/styles.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'error',
  aws: undefined,
};

function setup() {
  const logger = createLogger(config);
  const services = createServiceRegistry({ config, logger });
  const auth = createAuth({ config, logger, services });
  return createApp({ config, logger, services, gate: auth.gate, modules: [auth.module] });
}

describe('GET /assets/app.css', () => {
  it('serves the shared css to guests with long-lived immutable caching', async () => {
    const res = await setup().request('/assets/app.css', { headers: { accept: 'text/css' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/css');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await res.text()).toBe(APP_CSS);
  });

  it('ignores the version query', async () => {
    const res = await setup().request(APP_CSS_HREF);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(APP_CSS);
  });

  it('keeps other unregistered paths behind the login redirect', async () => {
    const app = setup();
    for (const path of ['/assets/other.css', '/assets/app.css/x', '/assets']) {
      const res = await app.request(path, { headers: { accept: 'text/html' } });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/login');
    }
  });
});
