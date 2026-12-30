import { renderAuthLayout, renderMessages } from './layout.js';

export function renderForgotPage(): string {
  return renderAuthLayout({
    title: 'パスワードの再設定',
    body: `      <h2>パスワードの再設定</h2>
      <p>登録したメールアドレスを入力してください。登録されている場合は、再設定コードをメールでお送りします。</p>
      <form data-auth-form data-endpoint="/auth/forgot" method="post">
        ${renderMessages({})}
        <label class="field">メールアドレス
          <input type="email" name="email" autocomplete="username" required />
        </label>
        <button type="submit" class="btn">再設定コードを送る</button>
      </form>
      <p class="links"><a href="/login">ログインへ戻る</a></p>`,
  });
}
