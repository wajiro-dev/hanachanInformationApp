import { describe, expect, it } from 'vitest';
import { APP_CSS_HREF } from '../../src/views/styles.js';
import { renderTopPage } from '../../src/views/top-page.js';

const user = { id: 'u1', email: 'fan@example.com' };

describe('renderTopPage', () => {
  it('keeps the unofficial notice for guests and shows no account bar', () => {
    const page = renderTopPage(undefined, '');
    expect(page).toContain('非公式');
    expect(page).not.toContain('data-auth-logout');
  });

  it('shows the signed-in email and a logout button wired to the auth script', () => {
    const page = renderTopPage({ id: 'u1', email: 'fan@example.com' }, '');
    expect(page).toContain('ログイン中');
    expect(page).not.toContain('fan@example.com');
    expect(page).toContain('data-auth-logout');
    expect(page).toContain('<script src="/auth/assets/client.js" defer></script>');
    expect(page).toContain('非公式');
  });

  it('shows four tabs to the existing URLs for signed-in users only', () => {
    const page = renderTopPage(user, '');
    const nav = page.slice(page.indexOf('<nav'), page.indexOf('</nav>'));
    expect(nav).toContain('aria-label="メイン"');
    for (const href of ['/news', '/schedule', '/chat', '/notifications']) {
      expect(nav).toContain(`href="${href}"`);
    }
    expect((nav.match(/<a /g) ?? []).length).toBe(4);
    const guest = renderTopPage(undefined, '');
    expect(guest).not.toContain('<nav');
    expect(guest).not.toContain('<header');
    expect(guest).not.toContain('/notifications');
    expect(guest).not.toContain('/chat');
  });

  it('marks only the current tab with aria-current', () => {
    const page = renderTopPage(user, '', { current: 'chat' });
    expect(page.match(/aria-current="page"/g)).toHaveLength(1);
    expect(page).toContain('<a href="/chat" aria-current="page">AIチャット</a>');
    expect(renderTopPage(user, '')).not.toContain('aria-current');
  });

  it('links the shared stylesheet and never emits inline styles', () => {
    const page = renderTopPage(user, '<p>x</p>', { hero: { title: 'T' }, current: 'news' });
    expect(page).toContain(`<link rel="stylesheet" href="${APP_CSS_HREF}" />`);
    expect(page).not.toContain('<style');
    expect(page).not.toContain('style=');
  });

  it('rejects <style> in headExtra', () => {
    expect(() => renderTopPage(undefined, '', { headExtra: '<style>a{}</style>' })).toThrow();
    expect(() => renderTopPage(undefined, '', { headExtra: '<STYLE>a{}</STYLE>' })).toThrow();
  });

  it('renders one escaped h1 hero with lead and the unofficial chip', () => {
    const page = renderTopPage(user, '', { hero: { title: '<T>', lead: 'a & b' } });
    expect(page.match(/<h1>/g)).toHaveLength(1);
    expect(page).toContain('<h1>&lt;T&gt;</h1>');
    expect(page).toContain('<p>a &amp; b</p>');
    expect(page).toContain('非公式ファンサイト');
    expect(renderTopPage(user, '')).not.toContain('<h1>');
  });

  it('always links the privacy policy in the footer', () => {
    for (const u of [user, undefined]) {
      const page = renderTopPage(u, '');
      expect(page.slice(page.indexOf('<footer'))).toContain('<a href="/privacy">');
    }
  });

  it('never renders the email address', () => {
    const page = renderTopPage({ id: 'u1', email: '<b>x</b>@example.com' }, '');
    expect(page).not.toContain('<b>x</b>');
    expect(page).not.toContain('x</b>@example.com');
    expect(page).not.toContain('example.com');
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
    const page = renderTopPage(undefined, '', {
      title: '<N>',
      headExtra: '<meta name="robots" content="noindex" />',
    });
    expect(page).toContain('<title>&lt;N&gt; - 大場花菜 情報まとめ</title>');
    expect(page).toContain('<meta name="robots" content="noindex" />');
    expect(renderTopPage(undefined, '')).toContain('<title>大場花菜 情報まとめ</title>');
  });
});
