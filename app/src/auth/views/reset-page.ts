import { PASSWORD_RULES_TEXT } from '../password-policy.js';
import { escapeHtml, renderAuthLayout, renderMessages } from './layout.js';

export interface ResetPageOptions {
  readonly email: string | undefined;
}

export function renderResetPage({ email }: ResetPageOptions): string {
  return renderAuthLayout({
    title: 'パスワードの再設定',
    body: `      <h2>新しいパスワードの設定</h2>
      <p>メールに届いた再設定コードと、新しいパスワードを入力してください。</p>
      <form data-auth-form data-endpoint="/auth/reset" method="post">
        ${renderMessages({})}
        <label>メールアドレス
          <input type="email" name="email" autocomplete="username" value="${escapeHtml(email ?? '')}" required />
        </label>
        <label>再設定コード
          <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" required />
        </label>
        <label>新しいパスワード
          <input type="password" name="newPassword" autocomplete="new-password" required />
        </label>
        <p>${PASSWORD_RULES_TEXT}</p>
        <button type="submit">パスワードを変更する</button>
      </form>
      <p>コードが届かない、または期限が切れた場合は、<a href="/forgot-password">再設定コードを再度依頼</a>してください。</p>
      <p><a href="/login">ログインへ戻る</a></p>`,
  });
}
