import { describe, expect, it } from 'vitest';
import { renderItemList, toDateBadge } from '../../../src/feed/views/item-list.js';
import type { FeedItem } from '../../../src/feed/types.js';

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  url: 'https://equal-love.jp/news/detail/1',
  title: 'タイトル<b>',
  date: '2026-12-30',
  category: 'MEDIA',
  source: 'news',
  firstSeenAt: '2026-12-30T00:00:00Z',
  lastSeenAt: '2026-12-30T00:00:00Z',
  ...over,
});

describe('toDateBadge', () => {
  it('derives day, month and weekday from YYYY-MM-DD', () => {
    expect(toDateBadge('2026-12-30')).toEqual({ day: '30', monthWeekday: '12月・水' });
    expect(toDateBadge('2026-01-04')).toEqual({ day: '4', monthWeekday: '1月・日' });
    expect(toDateBadge('2026-02-28')).toEqual({ day: '28', monthWeekday: '2月・土' });
  });

  it.each(['', 'abc', '2026/12/30', '2026-13-01', '2026-02-30', '2026-12-3'])(
    'returns undefined for %j',
    (value) => {
      expect(toDateBadge(value)).toBeUndefined();
    },
  );
});

describe('renderItemList', () => {
  it('renders a card with date badge, category tag and a new-tab official link', () => {
    const html = renderItemList([item()]);
    expect(html).toContain('<ul class="list">');
    expect(html).toContain('<li class="item day">');
    expect(html).toContain('<div class="date-badge"><b>30</b><span>12月・水</span></div>');
    expect(html).toContain('<span class="tag">MEDIA</span>');
    expect(html).toContain(
      '<a href="https://equal-love.jp/news/detail/1" target="_blank" rel="noopener noreferrer">タイトル&lt;b&gt;</a>',
    );
    expect(html).toContain('2026-12-30 / MEDIA');
    expect(html).not.toContain('<b>タイトル');
  });

  it('shows only the date text when the date cannot be parsed', () => {
    const html = renderItemList([item({ date: '近日' })]);
    expect(html).not.toContain('date-badge');
    expect(html).toContain('<li class="item">');
    expect(html).toContain('近日 / MEDIA');
  });

  it('skips items whose url is not an official detail url', () => {
    const html = renderItemList([item({ url: 'javascript:alert(1)', title: 'EVIL' })]);
    expect(html).not.toContain('EVIL');
  });
});
