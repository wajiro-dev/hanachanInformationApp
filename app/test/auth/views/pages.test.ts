import { describe, expect, it } from 'vitest';
import { renderAuthLayout, escapeHtml } from '../../../src/auth/views/layout.js';
import { renderLoginPage } from '../../../src/auth/views/login-page.js';
import { renderPrivacyPage } from '../../../src/auth/views/privacy-page.js';

describe('escapeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
    );
  });
});

describe('renderAuthLayout', () => {
  const page = renderAuthLayout({ title: 'テスト', body: '<p>本文</p>' });

  it('is a Japanese HTML document with the site name and the body', () => {
    expect(page).toContain('<html lang="ja">');
    expect(page).toContain('<title>テスト | 大場花菜 情報まとめ</title>');
    expect(page).toContain('<p>本文</p>');
  });

  it('always shows the unofficial notice and a link to the privacy policy', () => {
    expect(page).toContain('非公式');
    expect(page).toContain('href="/privacy"');
  });

  it('loads the client script from an external file', () => {
    expect(page).toContain('<script src="/auth/assets/client.js" defer></script>');
  });

  it('escapes the title', () => {
    expect(renderAuthLayout({ title: '<b>', body: '' })).toContain('&lt;b&gt;');
  });
});

describe('renderLoginPage', () => {
  const page = renderLoginPage({});

  it('has the email and password inputs in a form that posts to the login endpoint', () => {
    expect(page).toMatch(/<form[^>]*data-auth-form[^>]*data-endpoint="\/auth\/login"/);
    expect(page).toContain('name="email"');
    expect(page).toContain('type="email"');
    expect(page).toContain('name="password"');
    expect(page).toContain('type="password"');
  });

  it('has a Google login link and a privacy policy pointer next to it', () => {
    expect(page).toContain('href="/auth/google"');
    const google = page.indexOf('href="/auth/google"');
    const privacy = page.indexOf('href="/privacy"', google);
    expect(privacy).toBeGreaterThan(google);
  });

  it('links to sign up and password reset', () => {
    expect(page).toContain('href="/signup"');
    expect(page).toContain('href="/forgot-password"');
  });

  it('has an alert region that is hidden when there is no message', () => {
    expect(page).toMatch(/<p[^>]*role="alert"[^>]*data-auth-error[^>]*hidden/);
  });

  it('shows a server error and a notice, escaped', () => {
    const withMessages = renderLoginPage({ error: 'エラー<script>', notice: '確認が完了しました' });
    expect(withMessages).toContain('エラー&lt;script&gt;');
    expect(withMessages).not.toContain('エラー<script>');
    expect(withMessages).toContain('確認が完了しました');
    expect(withMessages).not.toMatch(/<p[^>]*role="alert"[^>]*hidden/);
  });
});

describe('renderPrivacyPage', () => {
  const page = renderPrivacyPage();

  it('describes collected data, external services and cookies', () => {
    expect(page).toContain('プライバシーポリシー');
    expect(page).toContain('メールアドレス');
    expect(page).toContain('Google');
    expect(page).toContain('Cookie');
  });

  it('states that the site is unofficial', () => {
    expect(page).toContain('非公式');
  });

  it('describes how AI chat questions are handled', () => {
    expect(page).toContain('AIチャット');
    expect(page).toContain('Bedrock');
    expect(page).toContain('保存しません');
    expect(page).toContain('APAC');
    expect(page).toContain('日本以外');
  });
});
