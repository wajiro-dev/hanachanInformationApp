import type { CurrentUser } from '../../http/feature-module.js';
import { escapeHtml } from '../../views/html.js';
import { renderTopPage } from '../../views/top-page.js';
import { formatJstDateTime } from '../jst.js';
import { isOfficialDetailUrl, SOURCE_URLS } from '../policy.js';
import type { FeedViewModel } from '../service.js';
import type { FeedItem, SourceKind } from '../types.js';

const SCREEN_LABELS: Readonly<Record<SourceKind, string>> = { news: 'NEWS', schedule: 'SCHEDULE' };

const STYLE = `<style>
  body { margin: 0 auto; padding: 0 12px; max-width: 40rem; font-family: sans-serif; line-height: 1.6; }
  nav a, nav [aria-current] { margin-right: 1em; }
  nav [aria-current] { font-weight: bold; }
  ul { list-style: none; padding: 0; }
  li { padding: 8px 0; border-bottom: 1px solid #ddd; overflow-wrap: anywhere; }
  .meta { font-size: 0.85em; color: #555; }
</style>`;

export interface FeedPageInput {
  readonly user: CurrentUser | undefined;
  readonly source: SourceKind;
  readonly view: FeedViewModel;
  /** 全状態で本文の前に出す固定の信頼済み HTML(例: SCHEDULE の当月分注記)。 */
  readonly notice?: string;
  /** 一覧部分のマークアップ。受け取る項目は描画可能(公式 URL 検証済み)なものだけ。 */
  readonly renderItems: (items: readonly FeedItem[]) => string;
}

/** 公式の詳細ページ URL として検証できる項目だけが描画してよい。 */
export function isRenderableItem(item: FeedItem): boolean {
  return isOfficialDetailUrl(item.url, item.source);
}

/** 外部リンク(公式ページ)。別タブで開く。URL は呼び出し側で検証済みの固定値か項目 URL のみ。 */
function externalLink(url: string, text: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
}

/** 項目のタイトルを検証済み公式 URL へのリンクにする。描画不可なら undefined。 */
export function renderItemLink(item: FeedItem): string | undefined {
  return isRenderableItem(item) ? externalLink(item.url, item.title) : undefined;
}

function renderNav(current: SourceKind): string {
  const link = (kind: SourceKind): string =>
    kind === current
      ? `<a href="/${kind}" aria-current="page">${SCREEN_LABELS[kind]}</a>`
      : `<a href="/${kind}">${SCREEN_LABELS[kind]}</a>`;
  return `<nav>${link('news')}${link('schedule')}</nav>`;
}

function renderSourceMeta(source: SourceKind, lastFetchedAt?: string, failed = false): string {
  const fetched =
    lastFetchedAt === undefined
      ? ''
      : ` 最終取得: ${escapeHtml(formatJstDateTime(lastFetchedAt))}(日本時間)`;
  const note = failed ? '<br />最新の取得に失敗しています' : '';
  return `<p class="meta">出典: ${externalLink(SOURCE_URLS[source], `公式サイト ${SCREEN_LABELS[source]}`)}${fetched}${note}</p>`;
}

function renderBody({ source, view, renderItems }: FeedPageInput): string {
  const official = externalLink(SOURCE_URLS[source], `公式サイトの${SCREEN_LABELS[source]}`);
  switch (view.kind) {
    case 'items': {
      const items = view.items.filter(isRenderableItem);
      const meta = renderSourceMeta(source, view.lastFetchedAt, view.lastFetchFailed);
      if (items.length === 0) {
        return `${meta}<p>該当なし: 表示できる項目がありません。${official}をご確認ください。</p>`;
      }
      return `${meta}${renderItems(items)}`;
    }
    case 'empty':
      return `${renderSourceMeta(source, view.lastFetchedAt, view.lastFetchFailed)}<p>該当なし: 表示できる項目がありません。${official}をご確認ください。</p>`;
    case 'no_data':
      return `${renderSourceMeta(source)}<p>まだ情報が未取得です。${official}をご確認ください。</p>`;
    case 'error':
      return `${renderSourceMeta(source)}<p>情報を表示できません。時間をおいて再度お試しください。${official}もご確認ください。</p>`;
    case 'disabled':
      return `<p>自動取得が無効になっています。公式サイトをご確認ください: ${externalLink(SOURCE_URLS.news, '公式 NEWS')} / ${externalLink(SOURCE_URLS.schedule, '公式 SCHEDULE')}</p>`;
  }
}

/** NEWS / SCHEDULE 共通のレイアウトでページ全体(HTML 文書)を描画する。 */
export function renderFeedPage(input: FeedPageInput): string {
  const label = SCREEN_LABELS[input.source];
  const main = `${renderNav(input.source)}\n<h1>${label}</h1>\n${input.notice ?? ''}${renderBody(input)}`;
  return renderTopPage(input.user, main, { title: label, headExtra: STYLE });
}
