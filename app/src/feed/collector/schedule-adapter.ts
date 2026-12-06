import * as cheerio from 'cheerio';
import { SOURCE_URLS } from '../policy.js';
import type { ParsedItem } from '../types.js';
import {
  buildItem,
  formatDateParts,
  type ParseIssue,
  type SourceAdapter,
} from './source-adapter.js';

const NUMBER_TOKEN = /^\d{1,4}$/;

function readNumber(text: string): number | undefined {
  const trimmed = text.trim();
  return NUMBER_TOKEN.test(trimmed) ? Number(trimmed) : undefined;
}

/**
 * 公式 SCHEDULE(当月のカレンダー)から カテゴリ・タイトル・日付・リンク の4要素だけを読み取る。
 * 日付は見出しの年月とセルの日から組み立てる。月送りの取得はしない。
 */
export function createScheduleAdapter(): SourceAdapter {
  return {
    kind: 'schedule',
    url: SOURCE_URLS.schedule,
    parse(html) {
      const $ = cheerio.load(html);
      const items: ParsedItem[] = [];
      const issues: ParseIssue[] = [];

      const year = readNumber($('.calendarHeader .year').first().text());
      const month = readNumber($('.calendarHeader .month').first().text());

      $('.calendarBody .cell').each((_, cell) => {
        const cellEl = $(cell);
        const day = readNumber(cellEl.find('span.date').first().text());
        // 年月日のいずれかが読めなければ日付なし(本文はヒントに渡さない)
        const date =
          year === undefined || month === undefined || day === undefined
            ? undefined
            : formatDateParts(year, month, day);

        cellEl.find('a[href]').each((__, el) => {
          const anchor = $(el);
          const result = buildItem('schedule', {
            title: anchor.find('span.tit').first().text(),
            date,
            category: anchor.find('span.cat').first().text().trim(),
            href: anchor.attr('href'),
          });
          if (result.ok) items.push(result.item);
          else issues.push(result.issue);
        });
      });

      return { items, issues };
    },
  };
}
