import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createNewsAdapter } from '../../../src/feed/collector/news-adapter.js';
import { SOURCE_URLS } from '../../../src/feed/policy.js';

const fixture = readFileSync(new URL('../fixtures/news.html', import.meta.url), 'utf8');
const wrap = (li: string): string => `<ul class="infoList">${li}</ul>`;

describe('createNewsAdapter', () => {
  const adapter = createNewsAdapter();

  it('kind と url を持つ(2.1)', () => {
    expect(adapter.kind).toBe('news');
    expect(adapter.url).toBe(SOURCE_URLS.news);
  });

  it('フィクスチャから4要素を読み取り、日付なし・リンク不正は issues に入る(2.2, 2.9)', () => {
    const { items, issues } = adapter.parse(fixture);
    expect(items).toEqual([
      {
        url: 'https://equal-love.jp/news/detail/90001',
        title: '【大場花菜】サンプル出演情報',
        date: '2026-12-05',
        category: 'INFO',
      },
      {
        url: 'https://equal-love.jp/news/detail/90002',
        title: '【＝LOVE】サンプル全体向けのお知らせ',
        date: '2026-12-01',
        category: 'INFO',
      },
      {
        url: 'https://equal-love.jp/news/detail/90003',
        title: '【サンプルメンバーB】他メンバー向けのお知らせ',
        date: '2026-11-30',
        category: 'MEDIA',
      },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reason).toBe('missing_date');
  });

  it('空の一覧は items も issues も空(2.9)', () => {
    expect(adapter.parse(wrap(''))).toEqual({ items: [], issues: [] });
    expect(adapter.parse('<html></html>')).toEqual({ items: [], issues: [] });
  });

  it('タイトルなしは missing_title', () => {
    const html = wrap(
      '<li><a href="/news/detail/1"><p class="date"><span class="catN">INFO</span>2026.01.02</p></a></li>',
    );
    const r = adapter.parse(html);
    expect(r.items).toEqual([]);
    expect(r.issues[0]?.reason).toBe('missing_title');
  });

  it('不正リンクは invalid_link、本文は hint に漏れない(7.4)', () => {
    const html = wrap(
      '<li><a href="https://evil.example/news/detail/1"><p class="date"><span class="catN">INFO</span>2026.01.02</p><p class="tit">T</p></a></li>',
    );
    const r = adapter.parse(html);
    expect(r.items).toEqual([]);
    expect(r.issues[0]?.reason).toBe('invalid_link');
  });
});
