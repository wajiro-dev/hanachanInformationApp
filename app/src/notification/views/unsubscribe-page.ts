import { renderCardPage } from '../../views/card-page.js';
import { escapeHtml } from '../../views/html.js';
import { CLIENT_SCRIPT_PATH } from './settings-page.js';

export const UNSUBSCRIBE_ENDPOINT = '/unsubscribe';

const HEAD = '<meta name="robots" content="noindex, nofollow" />';
const TITLE = '配信停止';

const DONE_BLOCK = (hidden: boolean): string =>
  `<div data-unsubscribe-done${hidden ? ' hidden' : ''}>
        <h2>配信を停止しました</h2>
        <p>以降、新着や予定のメールは送りません。再開したいときは、ログインして通知設定から ON にしてください。</p>
        <p class="links"><a href="/notifications">通知設定へ</a></p>
      </div>`;

/** 有効なリンクの確認画面。表示だけでは状態を変えない。確定は JavaScript の POST のみ。 */
export function renderUnsubscribeConfirmPage(token: string): string {
  const body = `      <div data-unsubscribe-pending>
        <h2>メール配信の停止</h2>
        <p>新着と予定のメールの配信を停止します。よろしければ、下のボタンを押してください。</p>
        <p><button type="button" class="btn" data-unsubscribe-confirm data-endpoint="${UNSUBSCRIBE_ENDPOINT}" data-token="${escapeHtml(token)}">配信を停止する</button></p>
        <noscript><p class="msg info">この操作には JavaScript が必要です。JavaScript を有効にするか、ログインして通知設定から OFF にしてください。</p></noscript>
      </div>
      ${DONE_BLOCK(true)}
      <p role="alert" class="msg err" data-notification-error hidden></p>`;
  return renderCardPage({
    title: TITLE,
    body,
    headExtra: HEAD,
    scripts: `<script src="${CLIENT_SCRIPT_PATH}" defer></script>`,
  });
}

export function renderUnsubscribeDonePage(): string {
  return renderCardPage({ title: TITLE, body: `      ${DONE_BLOCK(false)}`, headExtra: HEAD });
}

export function renderUnsubscribeInvalidPage(): string {
  const body = `      <h2>リンクが無効です</h2>
      <p>この配信停止のリンクは無効か、期限が切れています。設定は変更していません。</p>
      <p>ログインして、<a href="/notifications">通知設定</a>から OFF にできます。</p>`;
  return renderCardPage({ title: TITLE, body, headExtra: HEAD });
}
