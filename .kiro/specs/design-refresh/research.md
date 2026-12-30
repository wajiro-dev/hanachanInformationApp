# Research & Design Decisions

## Summary
- **Feature**: `design-refresh`
- **Discovery Scope**: Extension(既存の画面描画層の置き換え。機能・経路は変えない)
- **Key Findings**:
  - 画面の HTML は 4 系統の個別実装に散っている。`app/src/views/top-page.ts`(ログイン後の共通枠)、`app/src/auth/views/layout.ts`(認証系のカード枠)、`feed-layout.ts`/`chat-page.ts`/`settings-page.ts` の各 `<style>`、`unsubscribe-page.ts`(`NOTIFICATION_STYLE` を流用)。
  - クライアントスクリプト(`auth/client-script.ts`、`chatbot/client-script.ts`、`notification/client-script.ts`)は `data-*` 属性と `id` で要素を探す。クラス名には依存しないため、`data-*`/`id` を保てば見た目だけを差し替えられる。
  - 通知設定の状態表示は、スクリプトが `[data-notification-status]` の `textContent` を丸ごと置き換える。モックのバッジをこの要素の中に入れると、ON/OFF 切替後に古い表示が残る。
  - フィード項目の `date` は `normalizeDate` 済みの `YYYY-MM-DD` である。日・月・曜日は純粋関数で導ける。「今日」「NEW」の判定は現在時刻が必要で、描画関数に時計を持ち込むことになる。
  - モックの白文字 + オレンジのグラデーション、オレンジ文字は、要件 3.6(通常文字 4.5:1)を満たさない(下記の計算)。
  - Hono の `secureHeaders()` は既定では CSP を付けない。インフラ側にも CSP 設定は無い。現状はインライン `<style>` が動く。CloudFront のキャッシュは `CACHING_DISABLED` で、ブラウザ側のキャッシュは `cache-control` で決まる。
  - 認証ゲートの公開パスは `PUBLIC_PATHS` と `PUBLIC_PREFIXES`(`/auth/`)で管理されている。共通 CSS はログイン前の画面でも要るため、ここに載せる必要がある。

## Research Log

### 既存の画面描画層
- **Context**: 要件 1.3(共通スタイル)、2、6 の影響範囲を確定する。
- **Sources Consulted**: `app/src/views/*.ts`、`app/src/auth/views/*.ts`、`app/src/feed/views/*.ts`、`app/src/chatbot/views/chat-page.ts`、`app/src/notification/views/*.ts`、対応する `app/test/**/views` のテスト。
- **Findings**:
  - 依存方向は auth → feed → notification / chatbot である。通知の解除画面(`unsubscribe-page.ts`)は認証に依存できないため、カード枠は `auth` 配下ではなく共通の `views/` に置く必要がある。
  - `renderTopPage` は非公式表示とアカウントバーを出し、`headExtra` に `<style>` を受ける。フィード、チャット、通知設定がこれを使う。
  - 既存テストは `style` の個数、`aria-current`、リンク文字列を検証している(例: `feed-layout.test.ts`)。マークアップ期待値の更新が必要。
- **Implications**: 共通の枠を 2 つ(ログイン後の「アプリ枠」、ログイン前などの「カード枠」)に整理し、CSS は 1 つの静的資源へ移す。

### クライアントスクリプトとの結合点
- **Findings**: 認証は `form[data-auth-form]`、`[data-auth-error]`、`[data-auth-notice]`、`[data-auth-action]`、`[data-auth-logout]`、`input[name]`。チャットは `#chat-root/#chat-log/#chat-form/#chat-input/#chat-send/#chat-clear/#chat-status` と、ログ内の `data-role`(`user`/`assistant`/`sources`)。通知は `[data-notification-status]`、`[data-notification-toggle]`、`[data-notification-error]`、`[data-unsubscribe-pending]`、`[data-unsubscribe-done]`、`[data-unsubscribe-confirm]`。
- **Implications**: 吹き出しは `[data-role="user"]` などの属性セレクタだけで作れる。スクリプトは変更しない。

### コントラスト(要件 3.6)
- **Findings**(WCAG の相対輝度で計算):
  - 白 `#fff` と `#ffb347` は約 1.9:1、白と `#ff6a1a` は約 2.9:1。いずれも不足する。
  - アクセント色 `#f26b1d` を背景 `#fffaf4` に置くと約 3.0:1。文字色としては不足する。
  - インク色 `#2b2230` を `#ff6a1a` に置くと約 5.2:1、`#ffb347` に置くと約 9:1。グラデーション全域で 4.5:1 を満たす。
  - 文字用の濃いアクセント `#a63a08` を `#fffaf4` に置くと約 6:1、`#ffe8d6` に置いても 4.5:1 以上を保てる。
- **Implications**: グラデーションは装飾の背景として使い、その上の文字は濃いインク色にする。リンクやタブの文字には、背景色用とは別の「文字用アクセント」を使う。値の確認は単体テストで機械的に行う。

### 共通 CSS の配信
- **Findings**: ログイン前の画面でも CSS が要る。`/auth/` 配下の公開接頭辞に置く案と、専用パスを公開にする案がある。外部通信を増やさず、再取得を避けるにはクエリの版数とキャッシュ指定を併用する。
- **Implications**: 専用パス `/assets/app.css` を公開パスに追加し、内容のハッシュを版数としてクエリに付ける。

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A. 静的 CSS を 1 つ配信し、各画面は `<link>` で参照 | 共通 CSS をモジュールの文字列として持ち、`/assets/app.css` で返す | 要件 1.3、7.1、7.3 を満たす。インライン `<style>` が消える。キャッシュできる | 公開パスが 1 つ増える | 採用 |
| B. 共通 CSS を文字列にして各ページへ `<style>` で埋め込む | 画面ごとの記述は消えるが、毎回 HTML に含まれる | ゲート変更が不要 | 要件 7.3(再取得を避ける)を満たさない。HTML が重い | 却下 |
| C. ビルド時に CSS ファイルを生成 | 通常の静的資源の流れ | 慣れた構成 | ビルド工程の追加が過大。現行は `tsc` のみ | 却下 |

## Design Decisions

### Decision: 共通 CSS は TypeScript の文字列定数 + 専用ルート
- **Context**: 現行のビルドは `tsc` のみで、静的ファイルの同梱手順が無い。クライアントスクリプトも文字列定数として配信している(`CLIENT_SCRIPT_SOURCE`)。
- **Alternatives Considered**: 上表の B、C。
- **Selected Approach**: `app/src/views/styles.ts` に CSS 文字列を持ち、`/assets/app.css` で返す。クライアントスクリプトの配信と同じ流儀にそろえる。
- **Rationale**: 既存パターンに沿い、新しい工程を足さない。
- **Trade-offs**: CSS が TypeScript ファイルの中に入る。構文の補完は効かないが、規模(数百行)では許容できる。
- **Follow-up**: ハッシュ版数のクエリが CloudFront と Lambda 関数 URL を通ることを、デプロイ後の疎通確認で見る。

### Decision: 枠は 2 つに集約する
- **Context**: 認証系とフィード系で枠が別々で、通知解除はどちらにも属さない。
- **Selected Approach**: ログイン後の画面は「アプリ枠」(固定ヘッダー + ヒーロー + 本文 + フッター)。ログイン前の画面、プライバシー、通知解除は「カード枠」(中央のカード)。通知解除はメールのリンクから未ログインで開くためカード枠にする。
- **Rationale**: モック(`login.html` と `unsubscribe.html`)の構成と一致する。依存方向を保つため、カード枠は `views/` に置く。
- **Trade-offs**: 認証のレイアウト関数は新しいカード枠への薄い委譲になる。

### Decision: 通知の ON/OFF 状態はバッジにしない
- **Context**: スクリプトが状態文言の `textContent` を置き換えるため、状態依存の装飾が古くなる。
- **Selected Approach**: 状態は文言で示し、見た目は共通の「状態行」の見た目に統一する。モックのバッジは外す(モックも同じ修正を入れた)。
- **Rationale**: 要件 6(機能と経路の不変)を守り、クライアントスクリプトを変えない。
- **Trade-offs**: ON/OFF の視覚的な強調が弱くなる。必要なら別仕様でスクリプトの更新を伴って対応する。

### Decision: 「今日」「NEW」の印は付けない
- **Context**: モックにある印は現在時刻の判定が要る。描画関数は現在は時計を持たない。
- **Selected Approach**: 日付バッジは項目の日付だけから導く。印は見送る。
- **Rationale**: 要件に無い。純粋関数のまま保てる。

### Decision: 文字色はインク色 / 濃いアクセントに分ける
- **Selected Approach**: 上記「コントラスト」のとおり。ヒーローとボタンの文字は濃いインク色にする。モックの白文字からの変更点として利用者へ明示する。

## Risks & Mitigations
- モックの見た目(白文字)と異なる配色になる — 設計レビューで合意を取る。見た目の確認用に、モックにも同じ配色を反映する。
- 既存テストのマークアップ期待値が多い — 画面ごとに期待値を更新し、機能の検証(リンク先、`data-*`、`aria-*`)は残す。
- 公開パスの追加は認証ゲートの変更になる — パスは固定の完全一致 1 つだけにし、ゲートのテストを足す。
- クライアントスクリプトとの結合 — `data-*` と `id` を変えない。既存のスクリプトテストを通す。

## References
- `docs/design-mock/*.html` — 合意済みの見た目
- WCAG 2.1 SC 1.4.3 コントラスト(最低限)、SC 1.4.11 非テキストのコントラスト
