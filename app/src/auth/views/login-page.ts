import { escapeHtml, renderAuthLayout, renderMessages, type MessageOptions } from './layout.js';

export function renderLoginPage(messages: MessageOptions): string {
  return renderAuthLayout({
    title: 'ログイン',
    body: `      <h2>ログイン</h2>
      ${renderMessages(messages)}
      <form data-auth-form data-endpoint="/auth/login" method="post">
        <label class="field">メールアドレス
          <input type="email" name="email" autocomplete="username" required />
        </label>
        <label class="field">パスワード
          <input type="password" name="password" autocomplete="current-password" required />
        </label>
        <button type="submit" class="btn">ログイン</button>
      </form>
      <p><a class="btn ghost" href="/auth/google">${escapeHtml('Google でログイン')}</a></p>
      <p class="meta">Google ログインで取得する情報の扱いは、<a href="/privacy">プライバシーポリシー</a>をご確認ください。</p>
      <p class="links"><a href="/signup">新規登録はこちら</a><a href="/forgot-password">パスワードを忘れた方はこちら</a></p>`,
  });
}
