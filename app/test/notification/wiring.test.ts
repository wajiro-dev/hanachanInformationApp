import { describe, expect, it } from 'vitest';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import { composeApp } from '../../src/compose.js';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'error',
  aws: undefined,
};

const html = { accept: 'text/html' };

export async function setupComposedApp() {
  const logger = createLogger(config);
  const services = createServiceRegistry({ config, logger });
  const app = composeApp({ config, logger, services });
  const provider = services.resolve(authProviderDefinition);
  const login = async (email: string) => {
    await provider.signUp({ email, password: 'Abcdefgh12' });
    await provider.confirmSignUp({ email, code: LOCAL_CODE });
    const res = await provider.signIn({ email, password: 'Abcdefgh12' });
    if (!res.ok) throw new Error('sign in failed');
    const { idToken, accessToken, refreshToken } = res.value;
    return { cookie: `hn_id=${idToken}; hn_at=${accessToken}; hn_rt=${refreshToken}` };
  };
  return { app, login };
}

describe('composeApp (local mode)', () => {
  it('redirects the first page after login to the notification settings, then shows pages as usual', async () => {
    const { app, login } = await setupComposedApp();
    const { cookie } = await login('fan@example.com');

    const first = await app.request('/news', { headers: { ...html, cookie } });
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe('/notifications?welcome=1');

    const welcome = await app.request('/notifications?welcome=1', { headers: { ...html, cookie } });
    expect(welcome.status).toBe(200);
    expect(await welcome.text()).toContain('ON で登録しました');

    const second = await app.request('/news', { headers: { ...html, cookie } });
    expect(second.status).toBe(200);
    const body = await second.text();
    expect(body).toContain('href="/notifications"');
    expect(body).toContain('aria-label="メイン"');
    expect(body).toContain('>通知</a>');
  });

  it('keeps the notification routes behind the gate and the unsubscribe path public', async () => {
    const { app } = await setupComposedApp();
    const page = await app.request('/notifications', { headers: html });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/login');
    expect((await app.request('/unsubscribe')).status).toBe(200);
    expect((await app.request('/notifications/client.js')).status).toBe(200);
    expect((await app.request('/notifications/settings', { method: 'POST' })).status).toBe(401);
  });

  it('serves the chat page behind the gate and links to it from the account bar', async () => {
    const { app, login } = await setupComposedApp();
    const guest = await app.request('/chat', { headers: html });
    expect(guest.status).toBe(302);
    expect(guest.headers.get('location')).toBe('/login');
    expect((await app.request('/chat')).status).toBe(401);

    const { cookie } = await login('chat@example.com');
    await app.request('/notifications?welcome=1', { headers: { ...html, cookie } });
    const res = await app.request('/chat', { headers: { ...html, cookie } });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('href="/chat"');
    expect(body).toContain('AIチャット');
  });
});
