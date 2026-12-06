import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';

const readFixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

describe('feed fixtures', () => {
  it('news.html は正常項目・日付なし/リンク不正項目・他メンバー向け項目を含む', () => {
    const html = readFixture('news.html');
    expect(html.length).toBeGreaterThan(0);
    const $ = load(html);
    const items = $('ul.infoList li');
    expect(items.length).toBe(4);
    expect($('ul.infoList li a[href^="/news/detail/"]').length).toBeGreaterThanOrEqual(3);
    expect($('p.date .catN').length).toBeGreaterThan(0);
    expect(html).toMatch(/\d{4}\.\d{2}\.\d{2}/);
    expect(html).toContain('大場花菜');
    expect(html).toContain('サンプルメンバーB');
    // 日付なし項目と不正リンク項目が存在する
    expect(
      $('ul.infoList li p.date').filter((_, el) => !/\d{4}\.\d{2}\.\d{2}/.test($(el).text()))
        .length,
    ).toBe(1);
    expect(
      $('ul.infoList li a[href^="http://"], ul.infoList li a[href^="javascript:"]').length,
    ).toBe(1);
  });

  it('schedule.html は月カレンダーの正常項目・不正項目・他メンバー向け項目を含む', () => {
    const html = readFixture('schedule.html');
    expect(html.length).toBeGreaterThan(0);
    const $ = load(html);
    expect($('.calendarHeader .year').text()).toContain('2026');
    expect($('.calendarHeader .month').text()).toContain('12');
    expect($('.calendarBody .cell > span.date').length).toBeGreaterThan(0);
    expect($('.calendarBody .cell a[href^="/schedule/detail/"]').length).toBeGreaterThanOrEqual(3);
    expect($('.calendarBody .cell span.cat').length).toBeGreaterThan(0);
    expect($('.calendarBody .cell span.tit').length).toBeGreaterThan(0);
    expect(html).toContain('＝LOVE');
    expect(html).toContain('サンプルメンバーB');
    // 実在しない日(12/32)のセルと不正リンクが存在する
    expect(
      $('.calendarBody .cell > span.date').filter((_, el) => $(el).text().trim() === '32').length,
    ).toBe(1);
    expect($('.calendarBody .cell a[href^="javascript:"]').length).toBe(1);
  });
});
