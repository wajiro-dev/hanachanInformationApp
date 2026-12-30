import { describe, expect, it } from 'vitest';
import { CLIENT_SCRIPT_SOURCE } from '../../src/auth/client-script.js';
import { cookieOf, loginTokens, postJson, setupAuthApp } from './helpers.js';

const html = { accept: 'text/html' };

describe('auth pages', () => {
  it.each(['/login', '/signup', '/signup/confirm', '/forgot-password', '/reset-password'])(
    'serves %s without a session',
    async (path) => {
      const { app } = setupAuthApp();
      const res = await app.request(path, { headers: html });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(await res.text()).toContain('非公式');
    },
  );

  it('serves the privacy policy without a session', async () => {
    const { app } = setupAuthApp();
    const res = await app.request('/privacy', { headers: html });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('プライバシーポリシー');
  });

  it('serves the client script publicly as JavaScript', async () => {
    const { app } = setupAuthApp();
    const res = await app.request('/auth/assets/client.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/javascript');
    expect(await res.text()).toBe(CLIENT_SCRIPT_SOURCE);
  });

  it('prefills and escapes the email from the pending cookie, never from the query', async () => {
    const { app } = setupAuthApp();
    const cookie = (email: string) => ({
      headers: { cookie: `hn_pe=${encodeURIComponent(encodeURIComponent(email))}` },
    });
    const confirm = await (await app.request('/signup/confirm', cookie('a"b@example.com'))).text();
    expect(confirm).toContain('value="a&quot;b@example.com"');
    const reset = await (await app.request('/reset-password', cookie('<x>'))).text();
    expect(reset).toContain('value="&lt;x&gt;"');
    const query = await (await app.request('/signup/confirm?email=leak%40example.com')).text();
    expect(query).not.toContain('leak@example.com');
  });

  it('sets the pending email as an HttpOnly cookie instead of putting it in the URL', async () => {
    const { app } = setupAuthApp();
    const res = await postJson(app, '/auth/signup', {
      email: 'fan@example.com',
      password: 'Abcdefgh12',
    });
    expect(res.headers.get('set-cookie')).toMatch(/hn_pe=.*HttpOnly/i);
  });

  it('shows a known login error and the confirmed notice, ignoring unknown codes', async () => {
    const { app } = setupAuthApp();
    const denied = await (await app.request('/login?error=google_denied')).text();
    expect(denied).toContain('Google でのログインができませんでした');
    const unknown = await (await app.request('/login?error=<script>')).text();
    expect(unknown).not.toContain('<script>');
    expect(unknown).toMatch(/<p[^>]*role="alert"[^>]*hidden/);
    const confirmed = await (await app.request('/login?confirmed=1')).text();
    expect(confirmed).toContain('確認が完了しました');
    const reset = await (await app.request('/login?reset=1')).text();
    expect(reset).toContain('パスワードを変更しました');
  });
});

describe('logged-in users', () => {
  it.each(['/login', '/signup', '/signup/confirm', '/forgot-password', '/reset-password'])(
    'redirects %s to the first page',
    async (path) => {
      const { app, provider } = setupAuthApp();
      const tokens = await loginTokens(provider);
      const res = await app.request(path, { headers: { ...html, cookie: cookieOf(tokens) } });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/');
    },
  );

  it('still serves the privacy policy', async () => {
    const { app, provider } = setupAuthApp();
    const tokens = await loginTokens(provider);
    const res = await app.request('/privacy', { headers: { cookie: cookieOf(tokens) } });
    expect(res.status).toBe(200);
  });
});
