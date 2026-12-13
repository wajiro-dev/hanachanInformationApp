import type { CurrentUser } from '../../http/feature-module.js';
import { escapeHtml } from '../../views/html.js';
import { renderTopPage } from '../../views/top-page.js';
import type { Subscriber } from '../types.js';

export const CLIENT_SCRIPT_PATH = '/notifications/client.js';
export const SETTINGS_ENDPOINT = '/notifications/settings';

export const STATUS_TEXT = { on: '通知は ON です。', off: '通知は OFF です。' } as const;
export const ACTION_TEXT = { on: '通知を OFF にする', off: '通知を ON にする' } as const;

export const NOTIFICATION_STYLE = `<style>
  body { margin: 0 auto; padding: 0 12px; max-width: 40rem; font-family: sans-serif; line-height: 1.6; }
  main { overflow-wrap: anywhere; }
  button { font: inherit; padding: 0.6em 1em; cursor: pointer; }
  [role="alert"] { color: #b00020; }
  .notice { color: #1b5e20; }
  [hidden] { display: none; }
</style>`;

export interface SettingsPageInput {
  readonly user: CurrentUser;
  readonly subscriber: Subscriber | undefined;
  readonly welcome: boolean;
}

export function renderSettingsPage({ user, subscriber, welcome }: SettingsPageInput): string {
  const enabled = subscriber?.enabled === true;
  const state = enabled ? 'on' : 'off';
  const welcomeBlock = welcome
    ? `<p class="notice">通知を ON で登録しました。メールを受け取りたくない場合は、下のボタンで OFF にできます。</p>`
    : '';
  const body =
    subscriber === undefined
      ? `<p role="alert">通知の設定を読み込めませんでした。時間をおいてもう一度お試しください。</p>`
      : `<p data-notification-status>${STATUS_TEXT[state]}</p>
      <p>NEWS の新着と、その日の SCHEDULE の予定を、毎朝 7 時(日本時間)に 1 件ずつメールでお知らせします。送り先は <strong>${escapeHtml(subscriber.email)}</strong> です。</p>
      <p><button type="button" data-notification-toggle data-endpoint="${SETTINGS_ENDPOINT}" data-next-enabled="${enabled ? 'false' : 'true'}">${ACTION_TEXT[state]}</button></p>
      ${subscriber.deliverability === 'blocked' ? '<p>以前のメールが届かなかったため、送信を停止しています。ログインのメールアドレスを変更すると再開されます。</p>' : ''}`;
  const main = `      <h1>通知設定</h1>
      ${welcomeBlock}
      ${body}
      <p role="alert" data-notification-error hidden></p>
      <noscript><p>この画面の操作には JavaScript が必要です。JavaScript を有効にしてから、もう一度この画面を開いてください。</p></noscript>
      <p><a href="/news">NEWS に戻る</a></p>
      <script src="${CLIENT_SCRIPT_PATH}" defer></script>`;
  return renderTopPage(user, main, { title: '通知設定', headExtra: `${NOTIFICATION_STYLE}\n` });
}
