export const SITE_NAME = '大場花菜 情報まとめ';

export function renderTopPage(): string {
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${SITE_NAME}</title>
  </head>
  <body>
    <main>
      <h1>${SITE_NAME}</h1>
      <p>このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。</p>
    </main>
  </body>
</html>
`;
}
