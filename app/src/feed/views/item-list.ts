import { escapeHtml } from '../../views/html.js';
import type { FeedItem } from '../types.js';
import { renderItemLink } from './feed-layout.js';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export interface DateBadge {
  readonly day: string;
  readonly monthWeekday: string;
}

/** `YYYY-MM-DD` を UTC の暦日として解釈し、日・月・曜日を導く。解釈できなければ undefined。 */
export function toDateBadge(date: string): DateBadge | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return undefined;
  }
  return {
    day: String(day),
    monthWeekday: `${month}月・${WEEKDAYS[parsed.getUTCDay()]}`,
  };
}

/** カード、日付バッジ、カテゴリのタグ、公式リンクの項目リスト。受け取る項目は描画可能なものだけ。 */
export function renderItemList(items: readonly FeedItem[]): string {
  const rows = items.map((item) => {
    const link = renderItemLink(item);
    if (link === undefined) return '';
    const badge = toDateBadge(item.date);
    const badgeHtml =
      badge === undefined
        ? ''
        : `<div class="date-badge"><b>${badge.day}</b><span>${badge.monthWeekday}</span></div>`;
    const category = escapeHtml(item.category);
    return `<li class="item${badge === undefined ? '' : ' day'}">${badgeHtml}<div><span class="tag">${category}</span> ${link}<div class="meta">${escapeHtml(item.date)} / ${category}</div></div></li>`;
  });
  return `<ul class="list">${rows.join('')}</ul>`;
}
