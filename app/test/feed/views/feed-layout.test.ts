import { describe, expect, it } from 'vitest';
import { renderFeedPage, renderItemLink } from '../../../src/feed/views/feed-layout.js';
import type { FeedViewModel } from '../../../src/feed/service.js';
import type { FeedItem } from '../../../src/feed/types.js';

const user = { id: 'u1', email: 'a@example.com' };
const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  url: 'https://equal-love.jp/news/detail/1',
  title: 'タイトル<b>',
  date: '2025-01-01',
  category: 'NEWS',
  source: 'news',
  firstSeenAt: '2025-01-01T00:00:00Z',
  lastSeenAt: '2025-01-01T00:00:00Z',
  ...over,
});
const render = (source: 'news' | 'schedule', view: FeedViewModel): string =>
  renderFeedPage({
    user,
    source,
    view,
    renderItems: (items) => items.map((i) => `<li>${renderItemLink(i) ?? ''}</li>`).join(''),
  });

describe('renderFeedPage', () => {
  it('items: 一覧・出典・JST取得日時・相互リンク・非公式表示・共通 CSS のみ', () => {
    const html = render('news', {
      kind: 'items',
      items: [item()],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    });
    expect(html).toContain('2025-01-01 09:30');
    expect(html).toContain('href="https://equal-love.jp/news"');
    expect(html).toContain('href="/news" aria-current="page"');
    expect(html).toContain('href="/schedule"');
    expect(html).not.toContain('href="/schedule" aria-current');
    expect(html).toContain('非公式');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    const officialLinks = html.match(/<a href="https:\/\/equal-love\.jp[^>]*>/g) ?? [];
    expect(officialLinks.length).toBeGreaterThan(0);
    expect(officialLinks.every((a) => a.includes('target="_blank"'))).toBe(true);
    expect(html).toContain('タイトル&lt;b&gt;');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('最新の取得に失敗しています');
    expect(html).not.toContain('<style');
    expect(html).not.toContain('style=');
    expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/app\.css\?v=[0-9a-f]{12}"/);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>NEWS</h1>');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).not.toContain('a@example.com');
    expect(html).not.toContain('chat-input');
    expect(html).not.toContain('data-notification');
  });

  it('失敗の注記', () => {
    const f = render('news', {
      kind: 'items',
      items: [item()],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: true,
    });
    expect(f).toContain('最新の取得に失敗しています');
  });

  it('empty: 該当なしと画面対応の公式リンク', () => {
    const n = render('news', {
      kind: 'empty',
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: true,
    });
    expect(n).toContain('該当なし');
    expect(n).toContain('https://equal-love.jp/news');
    expect(n).toContain('最新の取得に失敗しています');
    const s = render('schedule', {
      kind: 'empty',
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    });
    expect(s).toContain('https://equal-love.jp/schedule');
    expect(s).toContain('href="/schedule" aria-current="page"');
  });

  it('no_data: 未取得', () => {
    const html = render('schedule', { kind: 'no_data' });
    expect(html).toContain('未取得');
    expect(html).toContain('https://equal-love.jp/schedule');
  });

  it('error: 表示できない', () => {
    const html = render('news', { kind: 'error' });
    expect(html).toContain('表示できません');
    expect(html).toContain('https://equal-love.jp/news');
  });

  it('disabled: 自動取得無効と両方の公式リンク', () => {
    const html = render('news', { kind: 'disabled' });
    expect(html).toContain('自動取得が無効');
    expect(html).toContain('https://equal-love.jp/news');
    expect(html).toContain('https://equal-love.jp/schedule');
  });

  it('不正 URL の項目は描画されない', () => {
    const html = render('news', {
      kind: 'items',
      items: [
        item({ url: 'javascript:alert(1)', title: 'EVIL1' }),
        item({ url: 'https://evil.example/news/detail/1', title: 'EVIL2' }),
        item({ url: 'https://equal-love.jp/news/detail/2', title: 'GOOD' }),
      ],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    });
    expect(html).not.toContain('EVIL');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('GOOD');
    expect(renderItemLink(item({ url: 'javascript:alert(1)' }))).toBeUndefined();
  });

  it('全項目が不正なら該当なし扱い', () => {
    const html = render('news', {
      kind: 'items',
      items: [item({ url: 'javascript:alert(1)' })],
      lastFetchedAt: '2025-01-01T00:30:00Z',
      lastFetchFailed: false,
    });
    expect(html).toContain('該当なし');
  });
});
