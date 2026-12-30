import { PASSWORD_RULES_TEXT } from '../password-policy.js';
import { renderAuthLayout, renderMessages } from './layout.js';

export function renderSignupPage(): string {
  return renderAuthLayout({
    title: '新規登録',
    body: `      <h2>新規登録</h2>
      <form id="signup-form" data-auth-form data-endpoint="/auth/signup" data-hold="password" data-next-step="confirm-form" method="post">
        ${renderMessages({})}
        <label class="field">メールアドレス
          <input type="email" name="email" autocomplete="username" required />
        </label>
        <label class="field">パスワード
          <input type="password" name="password" autocomplete="new-password" required />
        </label>
        <p class="meta">${PASSWORD_RULES_TEXT}</p>
        <button type="submit" class="btn">登録する</button>
      </form>
      <form id="confirm-form" data-auth-form data-endpoint="/auth/confirm" data-send-held method="post" hidden>
        <p>入力したメールアドレスに確認コードを送りました。コードを入力してください。</p>
        <p>届かない場合は、すでに登録済みの可能性があります。<a href="/login">ログイン</a>または<a href="/forgot-password">パスワード再設定</a>をお試しください。</p>
        ${renderMessages({})}
        <p class="msg ok" data-auth-notice hidden></p>
        <input type="hidden" name="email" />
        <label class="field">確認コード
          <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" required />
        </label>
        <button type="submit" class="btn">確認してログイン</button>
        <button type="button" class="btn ghost" data-auth-action data-endpoint="/auth/resend" data-fields="email">確認コードを再送する</button>
      </form>
      <p class="links"><a href="/login">ログインはこちら</a></p>
      <p class="meta">登録により取得する情報は、<a href="/privacy">プライバシーポリシー</a>をご確認ください。</p>`,
  });
}
