import { describe, expect, it } from 'vitest';
import { renderCardPage } from '../../src/views/card-page.js';
import { APP_CSS_HREF } from '../../src/views/styles.js';

describe('renderCardPage', () => {
  const page = renderCardPage({ title: '<ログイン>', body: '<h2>ログイン</h2>' });

  it('has a single h1 (brand) and the caller supplies the h2', () => {
    expect(page.match(/<h1>/g)).toHaveLength(1);
    expect(page.indexOf('<h1>')).toBeLessThan(page.indexOf('<h2>ログイン</h2>'));
  });

  it('links the shared stylesheet with no inline style', () => {
    expect(page).toContain(`<link rel="stylesheet" href="${APP_CSS_HREF}" />`);
    expect(page).not.toContain('<style');
    expect(page).not.toContain('style=');
  });

  it('shows the unofficial notice and privacy link in the footer, and escapes the title', () => {
    const footer = page.slice(page.indexOf('<footer'));
    expect(footer).toContain('非公式ファンサイト');
    expect(footer).toContain('<a href="/privacy">');
    expect(page).toContain('<title>&lt;ログイン&gt; | 大場花菜 情報まとめ</title>');
  });

  it('injects head extras and scripts, and supports the wide variant', () => {
    const custom = renderCardPage({
      title: 'x',
      body: '',
      headExtra: '<meta name="robots" content="noindex, nofollow" />',
      scripts: '<script src="/a.js" defer></script>',
      wide: true,
    });
    expect(custom).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(custom).toContain('<script src="/a.js" defer></script>');
    expect(custom).toContain('class="card wide"');
    expect(page).toContain('class="card"');
  });

  it('rejects <style> in headExtra', () => {
    expect(() => renderCardPage({ title: 'x', body: '', headExtra: '<style></style>' })).toThrow();
  });
});
