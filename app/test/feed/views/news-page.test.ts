import { describe, expect, it } from 'vitest';
import { renderNewsPage } from '../../../src/feed/views/news-page.js';
import type { FeedItem } from '../../../src/feed/types.js';

const user = { id: 'u1', email: 'a@example.com' };
const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  url: 'https://equal-love.jp/news/detail/1',
  title: 'タイトル',
  date: '2025-01-02',
  category: 'MEDIA',
  source: 'news',
  firstSeenAt: '2025-01-01T00:00:00Z',
  lastSeenAt: '2025-01-01T00:00:00Z',
  ...over,
});

describe('renderNewsPage', () => {
  it('タイトル・日付・カテゴリ・元ページリンクを表示する', () => {
    const html = renderNewsPage({
      user,
      view: {
        kind: 'items',
        items: [item()],
        lastFetchedAt: '2025-01-01T00:30:00Z',
        lastFetchFailed: false,
      },
    });
    expect(html).toContain(
      '<a href="https://equal-love.jp/news/detail/1" target="_blank" rel="noopener noreferrer">タイトル</a>',
    );
    expect(html).toContain('2025-01-02');
    expect(html).toContain('MEDIA');
    expect(html).not.toContain('当月分のみ');
  });

  it('XSS をエスケープし、不正 URL の項目は描画しない', () => {
    const html = renderNewsPage({
      user,
      view: {
        kind: 'items',
        items: [
          item({ title: '<script>x</script>', category: '<i>c</i>' }),
          item({ url: 'javascript:alert(1)', title: 'BAD' }),
        ],
        lastFetchedAt: '2025-01-01T00:30:00Z',
        lastFetchFailed: false,
      },
    });
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;i&gt;c&lt;/i&gt;');
    expect(html).not.toContain('BAD');
    expect(html).not.toContain('javascript:');
  });
});
