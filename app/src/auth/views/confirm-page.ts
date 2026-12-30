import { escapeHtml, renderAuthLayout, renderMessages } from './layout.js';

export interface ConfirmPageOptions {
  readonly email: string | undefined;
}

export function renderConfirmPage({ email }: ConfirmPageOptions): string {
  return renderAuthLayout({
    title: '確認コードの入力',
    body: `      <h2>確認コードの入力</h2>
      <p>メールアドレスに届いた確認コードを入力してください。確認が完了したら、ログイン画面からログインします。</p>
      <form data-auth-form data-endpoint="/auth/confirm" method="post">
        ${renderMessages({})}
        <p class="msg ok" data-auth-notice hidden></p>
        <label class="field">メールアドレス
          <input type="email" name="email" autocomplete="username" value="${escapeHtml(email ?? '')}" required />
        </label>
        <label class="field">確認コード
          <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" required />
        </label>
        <button type="submit" class="btn">確認する</button>
        <button type="button" class="btn ghost" data-auth-action data-endpoint="/auth/resend" data-fields="email">確認コードを再送する</button>
      </form>
      <p class="links"><a href="/login">ログインはこちら</a></p>`,
  });
}
