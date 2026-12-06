import { describe, expect, it } from 'vitest';
import {
  buildItem,
  formatDateParts,
  isRealDate,
  MAX_HINT_LENGTH,
  type RawItem,
} from '../../../src/feed/collector/source-adapter.js';

const base: RawItem = {
  title: 'タイトル',
  date: '2026.05.01',
  category: 'LIVE',
  href: '/news/detail/123',
};

describe('isRealDate', () => {
  it('実在する日付を受け入れる(うるう年を含む)', () => {
    expect(isRealDate(2024, 2, 29)).toBe(true);
    expect(isRealDate(2000, 2, 29)).toBe(true);
    expect(isRealDate(2026, 12, 31)).toBe(true);
  });
  it('存在しない日付を拒否する', () => {
    expect(isRealDate(2026, 2, 29)).toBe(false);
    expect(isRealDate(1900, 2, 29)).toBe(false);
    expect(isRealDate(2026, 4, 31)).toBe(false);
    expect(isRealDate(2026, 13, 1)).toBe(false);
    expect(isRealDate(2026, 0, 1)).toBe(false);
    expect(isRealDate(2026, 1, 0)).toBe(false);
    expect(isRealDate(2026.5, 1, 1)).toBe(false);
  });
});

describe('formatDateParts', () => {
  it('ゼロ埋めして YYYY-MM-DD にする', () => {
    expect(formatDateParts(2026, 5, 1)).toBe('2026-05-01');
  });
});

describe('buildItem', () => {
  it('NEWS 形式の日付(YYYY.MM.DD)とリンクから項目を作る', () => {
    expect(buildItem('news', base)).toEqual({
      ok: true,
      item: {
        url: 'https://equal-love.jp/news/detail/123',
        title: 'タイトル',
        date: '2026-05-01',
        category: 'LIVE',
      },
    });
  });
  it('SCHEDULE 形式(YYYY-MM-DD)も受け入れ、前後の空白を除く', () => {
    const r = buildItem('schedule', {
      title: ' 予定 ',
      date: formatDateParts(2024, 2, 29),
      category: ' EVENT ',
      href: '/schedule/detail/9',
    });
    expect(r).toEqual({
      ok: true,
      item: {
        url: 'https://equal-love.jp/schedule/detail/9',
        title: '予定',
        date: '2024-02-29',
        category: 'EVENT',
      },
    });
  });
  it('絶対 URL(公式ホスト)も受け入れる', () => {
    const r = buildItem('news', { ...base, href: 'https://equal-love.jp/news/detail/5' });
    expect(r.ok && r.item.url).toBe('https://equal-love.jp/news/detail/5');
  });

  it('タイトルが無い/空白は missing_title', () => {
    for (const title of [undefined, '', '   ']) {
      const r = buildItem('news', { ...base, title });
      expect(r).toMatchObject({ ok: false, issue: { reason: 'missing_title' } });
    }
  });
  it('日付が無ければ missing_date', () => {
    expect(buildItem('news', { ...base, date: undefined })).toMatchObject({
      ok: false,
      issue: { reason: 'missing_date' },
    });
    expect(buildItem('news', { ...base, date: ' ' })).toMatchObject({
      ok: false,
      issue: { reason: 'missing_date' },
    });
  });
  it('形式不正・実在しない日付は invalid_date', () => {
    for (const date of [
      '2026.02.30',
      '2026-02-29',
      '2026-13-01',
      '2026/05/01',
      'abc',
      '2026.5.1',
    ]) {
      expect(buildItem('news', { ...base, date })).toMatchObject({
        ok: false,
        issue: { reason: 'invalid_date' },
      });
    }
  });
  it('リンクが無ければ missing_link', () => {
    for (const href of [undefined, '', '  ']) {
      expect(buildItem('news', { ...base, href })).toMatchObject({
        ok: false,
        issue: { reason: 'missing_link' },
      });
    }
  });
  it('不正なリンクは invalid_link', () => {
    const bad = [
      '/schedule/detail/123', // 種別不一致
      '/news/detail/abc',
      '/news/detail/',
      '/news/detail/12?x=1',
      '/news/detail/12#top',
      '/news/detail/12/',
      'javascript:alert(1)',
      'https://example.com/news/detail/12',
      'https://equal-love.jp.evil.example/news/detail/12',
      'http://equal-love.jp/news/detail/12',
      'https://equal-love.jp/schedule/detail/12',
      'https://equal-love.jp/news/detail/12?x=1',
      '//equal-love.jp/news/detail/12',
      'news/detail/12',
    ];
    for (const href of bad) {
      expect(buildItem('news', { ...base, href }), href).toMatchObject({
        ok: false,
        issue: { reason: 'invalid_link' },
      });
    }
  });
  it('SCHEDULE 取得元では NEWS リンクを拒否する', () => {
    expect(buildItem('schedule', base)).toMatchObject({
      ok: false,
      issue: { reason: 'invalid_link' },
    });
  });
  it('hint は短く、タイトル本文を含めない', () => {
    const long = '/news/detail/' + 'x'.repeat(500);
    const r = buildItem('news', { ...base, title: '秘密の本文', href: long });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issue.hint.length).toBeLessThanOrEqual(MAX_HINT_LENGTH);
      expect(r.issue.hint).not.toContain('秘密の本文');
    }
    const m = buildItem('news', { ...base, title: undefined });
    expect(!m.ok && m.issue.hint.length).toBeGreaterThan(0);
  });
});
