import { describe, expect, it } from 'vitest';
import { renderTopPage } from '../../src/views/top-page.js';

describe('renderTopPage', () => {
  it('keeps the unofficial notice for guests and shows no account bar', () => {
    const page = renderTopPage(undefined, '');
    expect(page).toContain('非公式');
    expect(page).not.toContain('data-auth-logout');
  });

  it('shows the signed-in email and a logout button wired to the auth script', () => {
    const page = renderTopPage({ id: 'u1', email: 'fan@example.com' }, '');
    expect(page).toContain('fan@example.com');
    expect(page).toContain('data-auth-logout');
    expect(page).toContain('<script src="/auth/assets/client.js" defer></script>');
    expect(page).toContain('非公式');
  });

  it('links to the notification settings for signed-in users only', () => {
    expect(renderTopPage({ id: 'u1', email: 'fan@example.com' }, '')).toContain(
      '<a href="/notifications">通知設定</a>',
    );
    expect(renderTopPage(undefined, '')).not.toContain('/notifications');
  });

  it('links to the AI chat for signed-in users only', () => {
    expect(renderTopPage({ id: 'u1', email: 'fan@example.com' }, '')).toContain(
      '<a href="/chat">AIチャット</a>',
    );
    expect(renderTopPage(undefined, '')).not.toContain('/chat');
  });

  it('escapes the email', () => {
    const page = renderTopPage({ id: 'u1', email: '<b>x</b>@example.com' }, '');
    expect(page).not.toContain('<b>x</b>');
    expect(page).toContain('&lt;b&gt;x&lt;/b&gt;@example.com');
  });

  it('embeds the caller content inside main while keeping the notice and account bar', () => {
    const page = renderTopPage(
      { id: 'u1', email: 'fan@example.com' },
      '<section id="custom-content">hello</section>',
    );
    const main = page.slice(page.indexOf('<main>'), page.indexOf('</main>'));
    expect(main).toContain('<section id="custom-content">hello</section>');
    expect(page).toContain('非公式');
    expect(page).toContain('data-auth-logout');
  });

  it('keeps the notice regardless of the content', () => {
    expect(renderTopPage(undefined, '<p>x</p>')).toContain('非公式');
  });

  it('embeds mainContent as-is without escaping (trusted HTML fragment contract)', () => {
    const page = renderTopPage(undefined, '<b>raw</b> & <i>html</i>');
    expect(page).toContain('<b>raw</b> & <i>html</i>');
    expect(page).not.toContain('&lt;b&gt;raw');
  });

  it('adds an escaped title and trusted head content only when options are given', () => {
    const page = renderTopPage(undefined, '', { title: '<N>', headExtra: '<style>a{}</style>' });
    expect(page).toContain('<title>&lt;N&gt; - 大場花菜 情報まとめ</title>');
    expect(page).toContain('<style>a{}</style>');
    expect(renderTopPage(undefined, '')).toContain('<title>大場花菜 情報まとめ</title>');
  });
});
