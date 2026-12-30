import { escapeHtml } from './html.js';
import { APP_CSS_HREF } from './styles.js';
import { assertNoInlineStyle, renderSiteFooter, SITE_NAME } from './top-page.js';

export interface CardPageOptions {
  readonly title: string;
  /** カード内の本文(信頼済み HTML)。画面名は呼び出し側が `h2` で出す。 */
  readonly body: string;
  /** `<head>` に足す `<meta>` などの信頼済み HTML。`<style` を含むと例外にする。 */
  readonly headExtra?: string;
  /** 末尾に出す信頼済みの `<script>`。 */
  readonly scripts?: string;
  /** 幅広の変種(プライバシーポリシー用)。 */
  readonly wide?: boolean;
}

export function renderCardPage(options: CardPageOptions): string {
  const headExtra = assertNoInlineStyle(options.headExtra);
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title)} | ${SITE_NAME}</title>
    <link rel="stylesheet" href="${APP_CSS_HREF}" />
${headExtra === '' ? '' : `${headExtra}\n`}  </head>
  <body>
    <div class="wrap">
      <div class="card${options.wide === true ? ' wide' : ''}">
        <div class="brand">
          <h1>${SITE_NAME}</h1>
          <p>=LOVE 大場花菜さんの新着を、ひとつの場所で。</p>
        </div>
        <main class="card-body">
${options.body}
        </main>
      </div>
    </div>
${renderSiteFooter('card-footer')}${options.scripts === undefined ? '' : `    ${options.scripts}\n`}  </body>
</html>
`;
}
