import type { CurrentUser } from '../http/feature-module.js';
import { escapeHtml } from './html.js';
import { APP_CSS_HREF } from './styles.js';

export const SITE_NAME = '大場花菜 情報まとめ';
export const UNOFFICIAL_NOTICE =
  'このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。';

export type NavKey = 'news' | 'schedule' | 'chat' | 'notifications';

const NAV_ITEMS: readonly {
  readonly key: NavKey;
  readonly href: string;
  readonly label: string;
}[] = [
  { key: 'news', href: '/news', label: 'NEWS' },
  { key: 'schedule', href: '/schedule', label: 'SCHEDULE' },
  { key: 'chat', href: '/chat', label: 'AIチャット' },
  { key: 'notifications', href: '/notifications', label: '通知' },
];

export function assertNoInlineStyle(headExtra: string | undefined): string {
  if (headExtra !== undefined && /<style/i.test(headExtra)) {
    throw new Error('headExtra must not contain <style>; use the shared stylesheet');
  }
  return headExtra ?? '';
}

export function renderSiteFooter(className = 'site-footer'): string {
  return `    <footer class="${className}">
      <p>${UNOFFICIAL_NOTICE}</p>
      <p><a href="/privacy">プライバシーポリシー</a></p>
    </footer>
`;
}

function renderHeader(current: NavKey | undefined): string {
  const tabs = NAV_ITEMS.map(
    ({ key, href, label }) =>
      `<a href="${href}"${key === current ? ' aria-current="page"' : ''}>${label}</a>`,
  ).join('');
  return `    <header class="top">
      <div class="bar">
        <a class="logo" href="/news">HANA INFO</a>
        <nav class="tabs" aria-label="メイン">${tabs}</nav>
        <div class="account">
          <span>ログイン中</span>
          <button type="button" class="btn ghost" data-auth-logout>ログアウト</button>
        </div>
      </div>
    </header>
    <script src="/auth/assets/client.js" defer></script>
`;
}

function renderHero(hero: NonNullable<TopPageOptions['hero']>): string {
  const lead = hero.lead === undefined ? '' : `\n          <p>${escapeHtml(hero.lead)}</p>`;
  return `    <section class="hero">
      <div class="hero-card">
        <h1>${escapeHtml(hero.title)}</h1>${lead}
        <div class="chips"><span class="chip">非公式ファンサイト</span></div>
      </div>
    </section>
`;
}

export interface TopPageOptions {
  /** ページ名(エスケープされる)。`<title>` は「ページ名 - サイト名」になる。 */
  readonly title?: string;
  /** `<meta>` など `<head>` に足す信頼済み HTML。`<style` を含むと例外にする。 */
  readonly headExtra?: string;
  /** ヘッダーで現在位置にするタブ。 */
  readonly current?: NavKey;
  /** ヒーロー。h1 を含む。title と lead はエスケープされる。 */
  readonly hero?: { readonly title: string; readonly lead?: string };
}

/**
 * 共通レイアウト(固定ヘッダー・ヒーロー・非公式表示のフッター)でページ全体を描画する。
 *
 * `mainContent` は信頼済みの HTML 断片で、エスケープされずそのまま `<main>` に埋め込まれる。
 * 外部由来の文字列を含める場合は、呼び出し側が `escapeHtml` でエスケープしてから渡すこと。
 * 非公式表示は `mainContent` に関係なく常に出力される。
 */
export function renderTopPage(
  user: CurrentUser | undefined,
  mainContent: string,
  options: TopPageOptions = {},
): string {
  const title =
    options.title === undefined ? SITE_NAME : `${escapeHtml(options.title)} - ${SITE_NAME}`;
  const headExtra = assertNoInlineStyle(options.headExtra);
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <link rel="stylesheet" href="${APP_CSS_HREF}" />
${headExtra === '' ? '' : `${headExtra}\n`}  </head>
  <body>
${user === undefined ? '' : renderHeader(options.current)}${options.hero === undefined ? '' : renderHero(options.hero)}    <main>
${mainContent}
    </main>
${renderSiteFooter()}  </body>
</html>
`;
}
