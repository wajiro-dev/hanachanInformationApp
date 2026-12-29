import type { CurrentUser } from '../http/feature-module.js';
import { escapeHtml } from './html.js';

export const SITE_NAME = '大場花菜 情報まとめ';

function renderAccountBar(user: CurrentUser): string {
  return `    <p>
      ログイン中: ${escapeHtml(user.email)}
      <a href="/chat">AIチャット</a>
      <a href="/notifications">通知設定</a>
      <button type="button" data-auth-logout>ログアウト</button>
    </p>
    <script src="/auth/assets/client.js" defer></script>
`;
}

export interface TopPageOptions {
  /** ページ名(エスケープされる)。`<title>` は「ページ名 - サイト名」になる。 */
  readonly title?: string;
  /** `<head>` に追加する信頼済み HTML(`<style>` など)。エスケープされない。 */
  readonly headExtra?: string;
}

/**
 * 共通レイアウト(非公式表示・アカウントバー付き)でページ全体を描画する。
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
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
${options.headExtra ?? ''}  </head>
  <body>
${user === undefined ? '' : renderAccountBar(user)}    <p>このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。</p>
    <main>
${mainContent}
    </main>
  </body>
</html>
`;
}
