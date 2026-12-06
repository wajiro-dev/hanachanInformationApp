import * as cheerio from 'cheerio';
import { SOURCE_URLS } from '../policy.js';
import type { ParsedItem } from '../types.js';
import { buildItem, type ParseIssue, type SourceAdapter } from './source-adapter.js';

const DATE_TOKEN = /\d{4}\.\d{2}\.\d{2}/;

/** 公式 NEWS 一覧から タイトル・日付・カテゴリ・リンク の4要素だけを読み取る(本文・画像は読まない)。 */
export function createNewsAdapter(): SourceAdapter {
  return {
    kind: 'news',
    url: SOURCE_URLS.news,
    parse(html) {
      const $ = cheerio.load(html);
      const items: ParsedItem[] = [];
      const issues: ParseIssue[] = [];

      $('ul.infoList li a[href]').each((_, el) => {
        const anchor = $(el);
        const dateEl = anchor.find('p.date').first();
        const category = dateEl.find('span[class^=cat]').first().text().trim();
        // カテゴリ・NEW バッジを除いた直下のテキストだけから日付トークンを取り出す
        const dateText = dateEl.clone().children().remove().end().text();
        const result = buildItem('news', {
          title: anchor.find('p.tit').first().text(),
          date: DATE_TOKEN.exec(dateText)?.[0],
          category,
          href: anchor.attr('href'),
        });
        if (result.ok) items.push(result.item);
        else issues.push(result.issue);
      });

      return { items, issues };
    },
  };
}
