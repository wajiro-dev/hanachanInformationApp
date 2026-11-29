import type { CurrentUser } from '../http/feature-module.js';
import { escapeHtml } from './html.js';

export const SITE_NAME = '大場花菜 情報まとめ';

function renderAccountBar(user: CurrentUser): string {
  return `    <p>
      ログイン中: ${escapeHtml(user.email)}
      <button type="button" data-auth-logout>ログアウト</button>
    </p>
    <script src="/auth/assets/client.js" defer></script>
`;
}

export function renderTopPage(user: CurrentUser | undefined): string {
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${SITE_NAME}</title>
  </head>
  <body>
${user === undefined ? '' : renderAccountBar(user)}    <main>
      <h1>${SITE_NAME}</h1>
      <p>このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。</p>
    </main>
  </body>
</html>
`;
}
