import { escapeHtml } from '../../views/html.js';
import type { FeedItem } from '../types.js';
import { renderItemLink } from './feed-layout.js';

/** タイトル(公式リンク)・日付・カテゴリを持つ項目リスト。受け取る項目は描画可能なものだけ。 */
export function renderItemList(items: readonly FeedItem[]): string {
  const rows = items.map((item) => {
    const link = renderItemLink(item);
    if (link === undefined) return '';
    return `<li>${link}<br /><span class="meta">${escapeHtml(item.date)} / ${escapeHtml(item.category)}</span></li>`;
  });
  return `<ul>${rows.join('')}</ul>`;
}
