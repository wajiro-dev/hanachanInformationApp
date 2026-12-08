import { describe, expect, it } from 'vitest';
import { renderSchedulePage } from '../../../src/feed/views/schedule-page.js';
import type { FeedViewModel } from '../../../src/feed/service.js';
import type { FeedItem } from '../../../src/feed/types.js';

const user = { id: 'u1', email: 'a@example.com' };
const NOTICE = '表示している予定は公式サイトの当月分のみです。翌月以降の予定は含みません';
const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  url: 'https://equal-love.jp/schedule/detail/1',
  title: 'ライブ',
  date: '2025-01-10',
  category: 'LIVE',
  source: 'schedule',
  firstSeenAt: '2025-01-01T00:00:00Z',
  lastSeenAt: '2025-01-01T00:00:00Z',
  ...over,
});

describe('renderSchedulePage', () => {
  it('タイトル・日付・カテゴリ・元ページリンクと注記を表示する', () => {
    const html = renderSchedulePage({
      user,
      view: {
        kind: 'items',
        items: [item()],
        lastFetchedAt: '2025-01-01T00:30:00Z',
        lastFetchFailed: false,
      },
    });
    expect(html).toContain(
      '<a href="https://equal-love.jp/schedule/detail/1" target="_blank" rel="noopener noreferrer">ライブ</a>',
    );
    expect(html).toContain('2025-01-10');
    expect(html).toContain('LIVE');
    expect(html).toContain(NOTICE);
  });

  it('XSS エスケープと不正 URL 非表示', () => {
    const html = renderSchedulePage({
      user,
      view: {
        kind: 'items',
        items: [item({ title: '<b>t</b>' }), item({ url: 'https://evil.example/x', title: 'BAD' })],
        lastFetchedAt: '2025-01-01T00:30:00Z',
        lastFetchFailed: false,
      },
    });
    expect(html).toContain('&lt;b&gt;t&lt;/b&gt;');
    expect(html).not.toContain('<b>t');
    expect(html).not.toContain('BAD');
  });

  it.each<FeedViewModel>([
    {
      kind: 'items',
      items: [item()],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    },
    {
      kind: 'items',
      items: [item({ url: 'https://evil.example/x' })],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    },
    { kind: 'empty', lastFetchedAt: '2025-01-01T00:30:00Z', lastFetchFailed: false },
    { kind: 'no_data' },
    { kind: 'disabled' },
    { kind: 'error' },
  ])('注記は全状態で表示される: $kind', (view) => {
    expect(renderSchedulePage({ user, view })).toContain(NOTICE);
  });
});
