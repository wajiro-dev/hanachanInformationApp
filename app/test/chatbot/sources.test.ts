import { describe, expect, it } from 'vitest';
import { extractSources } from '../../src/chatbot/sources.js';
import type { Grounding } from '../../src/chatbot/grounding.js';
import type { GroundingItem } from '../../src/chatbot/types.js';

function item(id: string, overrides: Partial<GroundingItem> = {}): GroundingItem {
  return {
    id,
    source: 'news',
    title: `title-${id}`,
    date: '2026-05-01',
    category: 'c',
    url: `https://equal-love.jp/news/detail/${id.slice(1).padStart(4, '0')}`,
    ...overrides,
  };
}

function grounding(items: GroundingItem[]): Grounding {
  return { items, dataAsOf: {}, unavailableSources: [] };
}

describe('extractSources', () => {
  const g = grounding([item('N1'), item('N2'), item('N3')]);

  it('collects cited items in order of first appearance and maps to title/url/date', () => {
    expect(extractSources('答え[N3]と[N1]です', g)).toEqual([
      { title: 'title-N3', url: 'https://equal-love.jp/news/detail/0003', date: '2026-05-01' },
      { title: 'title-N1', url: 'https://equal-love.jp/news/detail/0001', date: '2026-05-01' },
    ]);
  });

  it('removes duplicates', () => {
    const result = extractSources('[N2] そして [N2] さらに [N1][N2]', g);
    expect(result.map((s) => s.title)).toEqual(['title-N2', 'title-N1']);
  });

  it('ignores identifiers that do not exist', () => {
    expect(extractSources('[N99] [N0] [N2]', g).map((s) => s.title)).toEqual(['title-N2']);
  });

  it('ignores text that is not a [N<digits>] citation', () => {
    expect(extractSources('N1 [N] [n1] [N1a] (N1) [ N1 ]', g)).toEqual([]);
  });

  it('returns an empty list when nothing is cited', () => {
    expect(extractSources('引用なし', g)).toEqual([]);
  });

  it('excludes items whose url is not an official detail page', () => {
    const bad = grounding([
      item('N1', { url: 'https://example.com/news/detail/1' }),
      item('N2', { url: 'https://equal-love.jp/news' }),
      item('N3', { source: 'schedule' }), // news URL with schedule source
      item('N4', { url: 'http://equal-love.jp/news/detail/4' }),
      item('N5'),
    ]);
    expect(extractSources('[N1][N2][N3][N4][N5]', bad).map((s) => s.title)).toEqual(['title-N5']);
  });
});
