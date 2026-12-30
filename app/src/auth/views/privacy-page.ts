import { renderAuthLayout } from './layout.js';

export function renderPrivacyPage(): string {
  return renderAuthLayout({
    title: 'プライバシーポリシー',
    wide: true,
    body: `      <h2>プライバシーポリシー</h2>
      <p>このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。</p>
      <h3>取得する情報</h3>
      <ul>
        <li>メールアドレス(新規登録とログインのために取得します)</li>
        <li>パスワード(ログインの確認にだけ使い、当サイトでは保存しません。認証基盤が管理します)</li>
        <li>Google でログインする場合は、Google から提供されるメールアドレス</li>
      </ul>
      <h3>利用目的</h3>
      <ul>
        <li>ログインした利用者の識別</li>
        <li>確認コードとパスワード再設定コードのメール送信</li>
      </ul>
      <h3>外部サービス</h3>
      <p>認証には Amazon Cognito、認証メールの送信には Amazon SES、Google ログインには Google のサービスを利用します。取得した情報は、これらのサービスに預けます。</p>
      <h3>AIチャット</h3>
      <p>AIチャットに入力した質問は、回答の生成のために Amazon Bedrock で処理します。質問と回答は当サイトに保存しません。</p>
      <p>回答の安全性の評価は、日本以外を含む APAC 圏内のリージョンで行われることがあります。</p>
      <h3>Cookie</h3>
      <p>ログイン状態を保つために Cookie を使います。Cookie の有効期間は最長 1 日です。ログアウトすると削除されます。</p>
      <h3>第三者への提供</h3>
      <p>法令に基づく場合を除き、取得した情報を第三者に提供しません。</p>
      <h3>お問い合わせ</h3>
      <p>お問い合わせ先は、公開時にこのページへ記載します。</p>
      <p class="links"><a href="/login">ログインへ戻る</a></p>`,
  });
}
