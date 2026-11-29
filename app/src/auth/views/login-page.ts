import { escapeHtml, renderAuthLayout, renderMessages, type MessageOptions } from './layout.js';

export function renderLoginPage(messages: MessageOptions): string {
  return renderAuthLayout({
    title: 'ログイン',
    body: `      <h2>ログイン</h2>
      ${renderMessages(messages)}
      <form data-auth-form data-endpoint="/auth/login" method="post">
        <label>メールアドレス
          <input type="email" name="email" autocomplete="username" required />
        </label>
        <label>パスワード
          <input type="password" name="password" autocomplete="current-password" required />
        </label>
        <button type="submit">ログイン</button>
      </form>
      <p><a class="button" href="/auth/google">${escapeHtml('Google でログイン')}</a></p>
      <p>Google ログインで取得する情報の扱いは、<a href="/privacy">プライバシーポリシー</a>をご確認ください。</p>
      <p><a href="/signup">新規登録はこちら</a></p>
      <p><a href="/forgot-password">パスワードを忘れた方はこちら</a></p>`,
  });
}
