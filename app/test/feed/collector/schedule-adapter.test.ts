import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createScheduleAdapter } from '../../../src/feed/collector/schedule-adapter.js';
import { SOURCE_URLS } from '../../../src/feed/policy.js';

const fixture = readFileSync(new URL('../fixtures/schedule.html', import.meta.url), 'utf8');
const link = (id: number, cat: string, tit: string): string =>
  `<a href="/schedule/detail/${id}"><span class="cat">${cat}</span><span class="tit">${tit}</span></a>`;
const page = (
  cells: string,
  header = '<span class="year">2026</span>年<span class="month">3</span>月',
): string => `<div class="calendarHeader">${header}</div><div class="calendarBody">${cells}</div>`;

describe('createScheduleAdapter', () => {
  const adapter = createScheduleAdapter();

  it('kind と url を持つ(2.1)', () => {
    expect(adapter.kind).toBe('schedule');
    expect(adapter.url).toBe(SOURCE_URLS.schedule);
  });

  it('フィクスチャから項目を読み取り、リンク不正・存在しない日付は issues に入る(2.2, 2.9)', () => {
    const { items, issues } = adapter.parse(fixture);
    expect(items).toEqual([
      {
        url: 'https://equal-love.jp/schedule/detail/80001',
        title: '【大場花菜】サンプルイベント',
        date: '2026-12-03',
        category: 'LIVE',
      },
      {
        url: 'https://equal-love.jp/schedule/detail/80002',
        title: '【＝LOVE】サンプル番組出演',
        date: '2026-12-10',
        category: 'MEDIA',
      },
      {
        url: 'https://equal-love.jp/schedule/detail/80003',
        title: '【サンプルメンバーB】他メンバー向けの予定',
        date: '2026-12-15',
        category: 'LIVE',
      },
    ]);
    expect(issues.map((i) => i.reason)).toEqual(['invalid_link', 'invalid_date']);
  });

  it('同じ日の複数項目をすべて読み取る(2.2)', () => {
    const html = page(
      `<div class="cell"><span class="date">7</span>${link(1, 'LIVE', 'A')}${link(2, 'MEDIA', 'B')}</div>`,
    );
    const { items, issues } = adapter.parse(html);
    expect(items.map((i) => [i.title, i.date])).toEqual([
      ['A', '2026-03-07'],
      ['B', '2026-03-07'],
    ]);
    expect(issues).toEqual([]);
  });

  it('項目のない日は items も issues も出さない', () => {
    const { items, issues } = adapter.parse(
      page('<div class="cell"><span class="date">9</span></div>'),
    );
    expect(items).toEqual([]);
    expect(issues).toEqual([]);
  });

  it('見出しの年月が読めないとき全項目を missing_date にする(2.9)', () => {
    const html = page(
      `<div class="cell"><span class="date">7</span>${link(1, 'LIVE', 'A')}${link(2, 'LIVE', 'B')}</div>`,
      '<span class="year"></span><span class="month">3</span>',
    );
    const { items, issues } = adapter.parse(html);
    expect(items).toEqual([]);
    expect(issues.map((i) => i.reason)).toEqual(['missing_date', 'missing_date']);
  });

  it('見出し自体がないときも missing_date', () => {
    const html = `<div class="calendarBody"><div class="cell"><span class="date">7</span>${link(1, 'LIVE', 'A')}</div></div>`;
    expect(adapter.parse(html).issues.map((i) => i.reason)).toEqual(['missing_date']);
  });

  it('日が読めないセルは missing_date', () => {
    const html = page(`<div class="cell"><span class="date">x</span>${link(1, 'LIVE', 'A')}</div>`);
    expect(adapter.parse(html).issues.map((i) => i.reason)).toEqual(['missing_date']);
  });

  it('診断ヒントに本文(タイトル)を含めない(7.4)', () => {
    const html = page(
      `<div class="cell"><span class="date">32</span>${link(1, 'LIVE', '秘密の本文タイトル')}</div>`,
    );
    const { issues } = adapter.parse(html);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.hint).not.toContain('秘密の本文タイトル');
  });
});
