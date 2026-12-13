import { escapeHtml } from '../../views/html.js';
import { renderTopPage } from '../../views/top-page.js';
import { CLIENT_SCRIPT_PATH, NOTIFICATION_STYLE } from './settings-page.js';

export const UNSUBSCRIBE_ENDPOINT = '/unsubscribe';

const HEAD = `  <meta name="robots" content="noindex, nofollow" />\n${NOTIFICATION_STYLE}\n`;

const DONE_BLOCK = (hidden: boolean): string =>
  `<div data-unsubscribe-done${hidden ? ' hidden' : ''}>
        <h1>配信を停止しました</h1>
        <p>以降、新着や予定のメールは送りません。再開したいときは、ログインして通知設定から ON にしてください。</p>
        <p><a href="/notifications">通知設定へ</a></p>
      </div>`;

/** 有効なリンクの確認画面。表示だけでは状態を変えない。確定は JavaScript の POST のみ。 */
export function renderUnsubscribeConfirmPage(token: string): string {
  const main = `      <div data-unsubscribe-pending>
        <h1>メール配信の停止</h1>
        <p>新着と予定のメールの配信を停止します。よろしければ、下のボタンを押してください。</p>
        <p><button type="button" data-unsubscribe-confirm data-endpoint="${UNSUBSCRIBE_ENDPOINT}" data-token="${escapeHtml(token)}">配信を停止する</button></p>
        <noscript><p>この操作には JavaScript が必要です。JavaScript を有効にするか、ログインして通知設定から OFF にしてください。</p></noscript>
      </div>
      ${DONE_BLOCK(true)}
      <p role="alert" data-notification-error hidden></p>
      <script src="${CLIENT_SCRIPT_PATH}" defer></script>`;
  return renderTopPage(undefined, main, { title: '配信停止', headExtra: HEAD });
}

export function renderUnsubscribeDonePage(): string {
  return renderTopPage(undefined, `      ${DONE_BLOCK(false)}`, {
    title: '配信停止',
    headExtra: HEAD,
  });
}

export function renderUnsubscribeInvalidPage(): string {
  const main = `      <h1>リンクが無効です</h1>
      <p>この配信停止のリンクは無効か、期限が切れています。設定は変更していません。</p>
      <p>ログインして、<a href="/notifications">通知設定</a>から OFF にできます。</p>`;
  return renderTopPage(undefined, main, { title: '配信停止', headExtra: HEAD });
}
