# Design Document

## Overview

**Purpose**: ログイン済みのファンと、メールのリンクや認証画面を開く利用者に対し、全画面で統一されたオレンジ基調の見た目を提供する。
**Users**: ファン(閲覧、チャット、通知設定)と、未ログインの利用者(登録、ログイン、再設定、配信停止)。
**Impact**: 画面描画層(`app/src/**/views`)の HTML と CSS を置き換える。ルート、API、クライアントスクリプト、認証ゲートの振る舞いは変えない。公開パスを 1 つ(`/assets/app.css`)追加する。

### Goals
- 共通 CSS 1 つと、2 種類の共通の枠(アプリ枠、カード枠)で全 10 画面を描画する
- インライン `<style>` を全画面から無くす
- コントラスト 4.5:1(通常文字)、フォーカス表示、見出し構造、`aria-*` を満たす
- 機能・経路・クライアントスクリプトを変えない

### Non-Goals
- 機能追加(NEWS/SCHEDULE への通知スイッチやチャット、集計表示、今日/NEW の印)
- クライアントスクリプトの変更、ON/OFF 状態のバッジ化
- CSP の新規導入(本設計は導入しても動く構成にとどめる)

## Boundary Commitments

### This Spec Owns
- 全対象画面の HTML 構造と CSS(クラス名、`<head>`、枠、ヒーロー、カード、フッター)
- 共通 CSS の配信パス `/assets/app.css` と、その版数・キャッシュ指定
- 共通の枠(アプリ枠、カード枠)の公開インターフェース

### Out of Boundary
- 認証、フィード、通知、チャットのルート・サービス・API・クライアントスクリプト
- 画面の文言のうち、機能に由来するもの(エラー文言、注意書き)の変更
- CloudFront やインフラの設定

### Allowed Dependencies
- `views/` は `http/feature-module.js` の型にのみ依存する
- 各機能の画面は `views/` の共通の枠を呼ぶ。逆向きの依存は作らない
- 依存方向 auth → feed → notification / chatbot を保つ。カード枠は `views/` に置き、通知から auth に依存しない

### Revalidation Triggers
- 共通の枠の関数シグネチャ(`renderTopPage` の options、カード枠の引数)を変える
- クライアントスクリプトが参照する `data-*` や `id` を変える
- 公開パスの一覧(`PUBLIC_PATHS`)を変える
- CSP を導入する(インライン `style` 属性を使っていない前提を確認する)

## Architecture

### Existing Architecture Analysis
- 各画面は文字列テンプレートの描画関数で、`<style>` は画面ごとに `headExtra` で渡している。
- 認証の画面は `renderAuthLayout`(カード風でない簡素な枠)、他は `renderTopPage` を使う。通知解除は未ログインで `renderTopPage` を使い、`NOTIFICATION_STYLE` を流用している。
- スクリプトは `data-*` と `id` で要素を探すため、クラス名の変更に影響されない。

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Browser --> AssetRoute
    Browser --> PageRoutes
    PageRoutes --> AppShell
    PageRoutes --> CardShell
    AppShell --> Styles
    CardShell --> Styles
    AssetRoute --> Styles
    Gate --> AssetRoute
```

- Selected pattern: 共通 CSS(静的資源として配信)+ 2 つの共通の枠。各機能の画面は枠に本文だけを渡す。
- Domain boundaries: 枠と CSS は `views/`、本文の構造は各機能の `views/`。
- Existing patterns preserved: 文字列テンプレート、`escapeHtml`、`data-*` による結合、クライアントスクリプトの文字列配信。
- New components rationale: 要件 1.3 と 7.3(共通の見た目、再取得なし)のため。

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | 手書き CSS(システムフォント、`prefers-color-scheme`、CSS 変数) | 全画面の見た目 | 外部フォント・CDN なし |
| Backend | Hono(既存) | CSS の配信ルート | `http/routes.ts` に追加 |
| Runtime | Node.js `node:crypto` | CSS 内容のハッシュ(版数) | 標準ライブラリのみ |

## File Structure Plan

### Directory Structure
```
app/src/views/
├── styles.ts          # 共通 CSS 文字列、配信パス、版数付き href。新規
├── card-page.ts       # カード枠(ログイン前・プライバシー・通知解除)。新規
├── top-page.ts        # アプリ枠(固定ヘッダー、ヒーロー、フッター)。変更
└── html.ts            # 既存(変更なし)
```

### Modified Files
- `app/src/http/routes.ts` — `GET /assets/app.css` を追加(`content-type: text/css`、`cache-control: public, max-age=31536000, immutable`)
- `app/src/auth/gate.ts` — `PUBLIC_PATHS` に `/assets/app.css` を追加
- `app/src/auth/views/layout.ts` — `STYLE` を削除し、カード枠に委譲。`renderMessages` は新しい部品クラスに対応
- `app/src/auth/views/{login,signup,confirm,forgot,reset,privacy}-page.ts` — フォーム部品のクラスとリンクの構造のみ更新
- `app/src/feed/views/feed-layout.ts` — `STYLE` と自前の `<nav>` を削除。アプリ枠のタブとヒーローを使う
- `app/src/feed/views/item-list.ts` — カード、日付バッジ、カテゴリのタグ
- `app/src/feed/views/schedule-page.ts` — 注記のクラス
- `app/src/chatbot/views/chat-page.ts` — `STYLE` と自前 `<nav>` を削除。吹き出し用の構造、送信ボタンの配置
- `app/src/notification/views/settings-page.ts` — `NOTIFICATION_STYLE` を削除。構造を更新
- `app/src/notification/views/unsubscribe-page.ts` — カード枠へ移行。見出しは `h2`、ブランドが `h1`
- `app/test/**` — 下記のテスト戦略のとおり

## System Flows

CSS の取得と再利用:

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as App
    B->>S: GET page
    S-->>B: HTML with link app.css version
    B->>S: GET assets app.css version
    S-->>B: 200 css immutable
    B->>B: next page reuses cached css
```

認証ゲートは `/assets/app.css` を公開パスとして通す。未ログインの画面でも同じ CSS を使う。

## Requirements Traceability

| Requirement | Summary | Components | Notes |
|-------------|---------|------------|-------|
| 1.1 | 共通のオレンジ配色 | Styles | 色のトークンを CSS 変数で定義 |
| 1.2 | 部品の共通規則 | Styles | `.btn`、`.field`、`.msg`、`.card`、リンク |
| 1.3 | 個別スタイルを持たない | Styles、全画面 | `<link>` のみ。テストで `<style` と `style=` の不在を確認 |
| 1.4 | システムフォントのみ | Styles | `font-family` はシステムフォントの列挙のみ。`@import` と `url(` を含まない |
| 1.5 | 公式素材なし | Styles、各画面 | 画像は使わない(CSS の図形のみ) |
| 2.1 | 固定ヘッダー | AppShell | ロゴ、タブ、「ログイン中」、ログアウト |
| 2.2 | 現在位置の判別 | AppShell | `aria-current="page"` と色・太さ |
| 2.3 | タブの遷移先 | AppShell | `/news`、`/schedule`、`/chat`、`/notifications` |
| 2.4 | 一覧のカードと日付バッジ | ItemList | `YYYY-MM-DD` から日・月・曜日を導く |
| 2.5 | ヒーロー | AppShell | NEWS、SCHEDULE、チャット、通知設定に表示 |
| 2.6 | 吹き出し | Styles | `[data-role]` セレクタ |
| 2.7 | 送信を横に大きく配置 | ChatPage | 入力欄と送信を同じ行に置き、送信は入力欄の高さに合わせる |
| 2.8 | 会話を消去を離す | ChatPage | ログ領域の見出し行の右端に置く文字リンク風のボタン |
| 2.9 | NEWS/SCHEDULE に機能を足さない | FeedLayout | 本文と出典のみ |
| 2.10 | ログイン前の画面の統一 | CardShell | 同じトークンと部品 |
| 3.1 | PC は 1 カラム中央寄せ | Styles | 本文の最大幅を絞る |
| 3.2 | スマホは 1 カラム、横スクロールなし | Styles | `overflow-wrap: anywhere`、固定幅なし |
| 3.3 | スマホで質問欄と送信が操作しやすい | Styles、ChatPage | 最小の押下面積 44px 以上 |
| 3.4, 3.5 | 暗い/明るい配色 | Styles | `prefers-color-scheme` で変数を切り替え |
| 3.6 | コントラスト | Styles | 文字色の組を定義し、テストで比率を検証 |
| 4.1 | フォーカス表示 | Styles | `:focus-visible` の太い外枠 |
| 4.2 | 見出し構造 | AppShell、CardShell | アプリ枠は `h1` をヒーローに、カード枠は `h1` をブランド、`h2` を画面名 |
| 4.3 | `aria-*`、ラベル、エラー通知の維持 | 各画面 | `role="alert"`、`role="log"`、`aria-live`、`label` を変えない |
| 4.4 | 色だけに依存しない | 各画面 | エラーと成功は既存の文言で示し、色は補助にとどめる。ON/OFF も文言で示す |
| 4.5 | 動きの抑制 | Styles | `prefers-reduced-motion: reduce` で遷移とホバーの動きを無効化 |
| 5.1 | 非公式表示 | AppShell、CardShell | 全枠のフッターで必ず出力 |
| 5.2 | 出典表記 | FeedLayout、各画面 | 本文側の出典を変えない |
| 5.3 | メール非表示 | AppShell | ヘッダーは「ログイン中」のみ。入力欄の初期値(既存)は除く |
| 5.4 | 「ログイン中」のみ | AppShell | 文言と構造を固定 |
| 5.5 | 通知先を文言のみ | SettingsPage | 既存文言を維持 |
| 5.6 | URL にメールを載せない | 認証ルート | 変更なし(既存の Cookie 受け渡し) |
| 6.1 | URL・送信先・入力名を変えない | 全画面 | `data-endpoint`、`name`、`href` を維持。ルートの差分なし |
| 6.2 | 認証ゲート | Gate | 追加の公開パスは `/assets/app.css` のみ |
| 6.3 | 各操作の結果 | 全画面 | クライアントスクリプトを変えない |
| 6.4 | エラー文言 | 全画面 | 文言は変えず、メッセージ部品に載せる |
| 6.5 | 既存テスト | テスト | マークアップ期待値のみ更新 |
| 7.1 | 追加の外部通信なし | Styles | 同一オリジンの CSS 1 つのみ |
| 7.2 | 外部資源を読み込まない | Styles、全画面 | インライン `style` 属性なし、外部 URL なし |
| 7.3 | キャッシュ | AssetRoute | `immutable` と内容ハッシュの版数 |

## Components and Interfaces

| Component | Layer | Intent | Req Coverage | Key Dependencies |
|-----------|-------|--------|--------------|------------------|
| Styles | Views | 共通 CSS と配信パスを提供 | 1.x、3.x、4.1、4.5、7.x | node:crypto |
| AssetRoute | HTTP | CSS を配信 | 7.3 | Styles |
| AppShell | Views | ログイン後の枠 | 2.1〜2.3、2.5、4.2、5.x | Styles |
| CardShell | Views | カードの枠 | 2.10、4.2、5.1 | Styles |
| FeedLayout / ItemList | Feed views | NEWS、SCHEDULE の本文 | 2.4、2.9、5.2 | AppShell |
| ChatPage | Chatbot views | チャットの本文 | 2.6〜2.8、3.3 | AppShell |
| SettingsPage / UnsubscribePage | Notification views | 通知設定、配信停止 | 5.5 | AppShell、CardShell |
| Auth views | Auth views | 認証系の画面 | 2.10、6.x | CardShell |

### Views

#### Styles(`app/src/views/styles.ts`)

```typescript
/** 色の名前(例: ink、bg、surface、muted、accentText、onGrad、gradFrom、gradTo、line)。 */
export type ColorToken = 'ink' | 'bg' | 'surface' | 'muted' | 'line' | 'accent' | 'accentText' | 'accentSoft' | 'onGrad' | 'gradFrom' | 'gradTo' | 'focus';
/** 色の定義。明・暗の 2 組。CSS 変数はここから生成し、CSS 本文に色の直書きをしない。 */
export const PALETTE: {
  readonly light: Readonly<Record<ColorToken, string>>;
  readonly dark: Readonly<Record<ColorToken, string>>;
};
/** 文字と背景の組。テストが比率を検証する対象を、ここで宣言する。 */
export const CONTRAST_PAIRS: readonly {
  readonly text: ColorToken;
  readonly background: ColorToken;
  readonly min: 3 | 4.5;
}[];
export const APP_CSS: string;
export const APP_CSS_PATH = '/assets/app.css';
/** 内容の SHA-256 先頭 12 桁を版数に付けた href。 */
export const APP_CSS_HREF: string;
```

- **トークン**(CSS 変数)
  - 背景 `--bg`、面 `--surface`、文字 `--ink`、補助文字 `--muted`、枠線 `--line`
  - 装飾用のグラデーション `--grad`(`#ffb347` → `#ff6a1a`)、強調 `--accent`(`#f26b1d`、装飾と大きい図形のみ)
  - 文字用アクセント `--accent-text`(明: `#a63a08`、暗: `#ffb067`)
  - グラデーション上の文字 `--on-grad`(`#2b2230`)
- **配色の規則**: グラデーション上の文字は `--on-grad`。リンク、現在位置のタブ、文字のボタンは `--accent-text`。`--accent` は文字には使わない。
- **色の持ち方**: 色はすべて `PALETTE` の定数に置き、`:root` と `prefers-color-scheme: dark` の CSS 変数をそこから生成する。部品の CSS は変数だけを参照し、色の値を直書きしない。グラデーションの両端も `ColorToken` として持つ。
- **コントラストの対象の組**(`CONTRAST_PAIRS` で宣言する): `--ink`/`--bg`、`--ink`/`--surface`、`--muted`/`--bg`、`--muted`/`--surface`、`--accent-text`/`--bg`、`--accent-text`/`--surface`、`--accent-text`/タブの選択背景、`--on-grad`/グラデーション両端。明暗の両方で 4.5:1 以上。枠線やフォーカス外枠は 3:1 以上。
- **部品**: `.btn`(主)、`.btn.ghost`、`.link-btn`、`.field`、`.msg`(`.ok`、`.err`、`.info`)、`.card`、`.list`/`.item`、`.tag`、`.date-badge`、`.panel`、`.notes`。吹き出しはクラスを使わず `[data-role]` で作る。
- **レイアウト**: 本文の最大幅は約 56rem(アプリ枠)、26rem(カード枠。プライバシーは約 40rem)。固定幅なし。
- **動き**: ホバーの浮き上がりと遷移は `@media (prefers-reduced-motion: no-preference)` の中にだけ書く。
- **文字を載せてよい面**: 不透明な単色の面と、両端を `CONTRAST_PAIRS` で検証済みのグラデーションだけ。半透明の面(ヘッダーの `color-mix` の背景、ヒーローの装飾の円など)は装飾専用で、文字を載せない。ヘッダーの文字は、半透明の背景の下にある `--bg` に対して検証する。
- **禁止**: `@import`、`url(`、`@font-face`、外部 URL。

#### AssetRoute(`app/src/http/routes.ts`)

```typescript
// GET /assets/app.css
//   200, content-type: text/css; charset=utf-8,
//   cache-control: public, max-age=31536000, immutable
```

- クエリ(版数)は無視する。公開パスとして `PUBLIC_PATHS` に完全一致で追加する。

#### AppShell(`app/src/views/top-page.ts`)

```typescript
export type NavKey = 'news' | 'schedule' | 'chat' | 'notifications';

export interface TopPageOptions {
  readonly title?: string;
  /** `<meta>` など `<head>` に足す信頼済み HTML。`<style` を含むと例外にする。 */
  readonly headExtra?: string;
  /** ヘッダーで現在位置にするタブ。 */
  readonly current?: NavKey;
  /** ヒーロー。h1 を含む。title と lead はエスケープされる。 */
  readonly hero?: { readonly title: string; readonly lead?: string };
}

export function renderTopPage(
  user: CurrentUser | undefined,
  mainContent: string,
  options?: TopPageOptions,
): string;
```

- `<head>` は `<link rel="stylesheet" href="${APP_CSS_HREF}">` を必ず含む。
- ログイン済みのとき、固定ヘッダー(ロゴ、`<nav aria-label="メイン">` のタブ 4 つ、「ログイン中」、`data-auth-logout` のボタン、`/auth/assets/client.js`)を出す。`user` が無いときはヘッダーを出さない。
- `hero` があるときは `<section class="hero">` に `h1`、副題、「非公式ファンサイト」の表示を出す。
- フッターに非公式表示の文と、プライバシーポリシーへのリンクを必ず出す。
- メールアドレスは出力しない。
- `headExtra` は `<meta>` など `<head>` に足す要素専用とする(通知解除の `noindex` など)。`<style` を含む値は、描画時に例外にして拒否する。本仕様の移行後は、どの画面も `<style>` を渡さない。

#### CardShell(`app/src/views/card-page.ts`)

```typescript
export interface CardPageOptions {
  readonly title: string;
  /** カード内の本文(信頼済み HTML)。 */
  readonly body: string;
  /** `<head>` に足す `<meta>` などの信頼済み HTML。`<style` を含むと例外にする。 */
  readonly headExtra?: string;
  /** 末尾に出す信頼済みの `<script>`。 */
  readonly scripts?: string;
}
export function renderCardPage(options: CardPageOptions): string;
```

- ブランド部(`h1` にサイト名、副題)、本文(画面名は呼び出し側が `h2` で出す)、フッター(非公式表示、プライバシーへのリンク)の構造にする。
- `renderAuthLayout` は、`CLIENT_SCRIPT_PATH` の `<script>` を `scripts` に渡してこれを呼ぶ薄い関数にする。

### Feed views

- `renderFeedPage` は `renderTopPage` に `current`、`hero`(画面名と副題)を渡す。本文は出典の行、注記(SCHEDULE の当月分のみ)、一覧のみ。
- 一覧の各項目は次の構造。

```html
<li class="item day">
  <div class="date-badge"><b>30</b><span>12月・水</span></div>
  <div>
    <span class="tag">MEDIA</span>
    <a href="..." target="_blank" rel="noopener noreferrer">タイトル</a>
    <div class="meta">2026-12-30 / MEDIA</div>
  </div>
</li>
```

- 日付バッジは `YYYY-MM-DD` を UTC の日付として解釈する純粋関数で、日・月・曜日を導く。日付が解釈できないときはバッジを出さず、日付の文字列だけを表示する。
- 公式 URL の検証(`isRenderableItem`)と出典・取得失敗の文言は変更しない。

### Chatbot views

- `renderChatPage` は `current: 'chat'`、ヒーローを渡す。注意書き 3 項目は `class="notes"` のリストでそのまま出す。
- 構造:
  - ログ領域の上に「会話を消去」(`#chat-clear`、`class="link-btn"`)を右寄せで置く
  - `#chat-log`(`role="log"`、`aria-live="polite"`)、`#chat-status`(`role="status"`)
  - フォームは、ラベル + `#chat-input`(`textarea`)の列と、`#chat-send`(送信)を横並びにし、送信ボタンは入力欄と同じ高さに伸ばす。幅が狭いときは縦に並べ、送信は横いっぱいにする
- 吹き出しは `#chat-log > [data-role="user"]`(右、グラデーション背景、`--on-grad`)、`[data-role="assistant"]`(左、薄い面)、`[data-role="sources"]`(補足の面)の CSS で作る。スクリプトは変更しない。

### Notification views

- 設定画面: `current: 'notifications'`、ヒーロー。`[data-notification-status]` は状態行として表示するだけで、装飾は付けない。ボタンは `.btn`。エラーは `.msg.err` の `role="alert"`(`hidden` の仕組みはそのまま)。送信停止の文言は `.msg.err`、登録直後は `.msg.ok`。
- 配信停止の画面: カード枠。確認画面、完了、無効の 3 状態。画面名は `h2`。`[data-unsubscribe-pending]`/`[data-unsubscribe-done]` の切替構造を維持する。`<meta name="robots" content="noindex, nofollow">` を `headExtra` で渡す。

### Auth views

- 全 6 画面を `renderAuthLayout`(カード枠)で描画する。フォーム部品のクラス(`.field` など)を足す。`name`、`data-*`、`autocomplete`、`required`、`value`(確認コード画面と再設定画面のメール初期値)は変えない。
- プライバシーの画面は本文が長いため、カード枠の幅広の変種(`wide`)を使う。

## Data Models

なし。永続データ、API の契約、型の変更はない。

## Error Handling

- 共通 CSS の配信は静的な文字列で、失敗の経路は持たない。CSS が取得できなくても、HTML の構造だけで操作可能(機能は損なわれない)。
- 日付バッジは解釈できない日付で例外を出さず、バッジを省略する。
- 既存のエラー文言と `role="alert"` の経路は変えない。

## Testing Strategy

### 単体テスト
- `styles.test.ts`: `APP_CSS` に `@import`、`url(`、`@font-face`、`http` を含まない(1.4、7.1、7.2)。`prefers-color-scheme: dark` と `prefers-reduced-motion` を含む(3.4、4.5)。`CONTRAST_PAIRS` の各組について、`PALETTE` の明暗の値から比率を計算し、`min`(通常文字は 4.5:1、枠線とフォーカス外枠は 3:1)以上であること(3.6)。`APP_CSS` に 16 進数の色の直書きがなく(グラデーションを含む)、すべて変数経由であること。文字を載せる面が半透明でないこと(3.6、4.4)。
- `top-page.test.ts`: `headExtra` に `<style` を含めると例外になる(1.3、7.2)。`<link rel="stylesheet" href="/assets/app.css?v=…">` を含む。`<style`、`style=` を含まない(1.3)。ログイン時にヘッダーの 4 つのタブ、`current` のタブにだけ `aria-current="page"`(2.1〜2.3)、「ログイン中」と `data-auth-logout` を含み、メールを含まない(5.3、5.4)。ログイン前はヘッダーが無い。非公式表示とプライバシーのリンクが常にある(5.1)。ヒーローは `h1` が 1 つ(4.2)。
- `card-page.test.ts`: `h1` が 1 つ、画面名が `h2`、非公式表示、スクリプトとメタの差し込み(4.2、5.1)。
- `item-list.test.ts`(新規): `2026-12-30` から日、月、曜日(水)が出る。解釈できない日付ではバッジを出さない。タイトルのエスケープと、検証済み URL のリンク(`target`、`rel`)を維持する(2.4)。

### 画面ごとの描画テスト(既存の更新)
- `feed-layout.test.ts`: `<style` が無いこと、出典、JST 取得時刻、`aria-current`、SCHEDULE の注記、`data-*` に変更がない(2.9、5.2)。NEWS と SCHEDULE の本文にチャットや通知スイッチがない(2.9)。
- `chat-page.test.ts`: `#chat-root` から `#chat-status` までの `id`、`role="log"`、`aria-live`、`maxlength`、3 つの注意書き、送信が入力欄と同じフォームにあり、「会話を消去」が `type="button"` で送信の前後に隣接しない(2.7、2.8、4.3)。
- `pages.test.ts`(通知): `data-notification-*` と `data-unsubscribe-*` を維持、配信停止の 3 状態、`noindex`、画面名が `h2`(6.3)。
- `flow-pages.test.ts`、`pages.test.ts`(認証): 6 画面のフォームの `data-endpoint`、`name`、`autocomplete`、メール初期値(確認コードと再設定のみ)、`role="alert"`(5.6、6.1、6.4)。全画面で `<style` が無く、非公式表示がある(1.3、5.1)。

### 統合テスト
- `assets-route.test.ts`(新規): 未ログインで `GET /assets/app.css` が 200、`content-type: text/css`、`cache-control` に `immutable`。ゲートが他の未登録パスを従来どおり 302 にする(6.2、7.3)。
- 既存の `app-integration.test.ts`、`routes-pages.test.ts`、`web-flow.test.ts`、`client-script.test.ts` がそのまま通る(6.1、6.3、6.5)。

### 手動確認
- `docs/design-mock/*.html` と実画面を、明/暗、PC/スマホ(幅 360px 前後)で見比べる。キーボードだけでログイン、チャット送信、通知の切替ができる。ブラウザの開発者ツールで 2 回目以降の CSS がキャッシュから読まれる。

## Security Considerations

- インライン `style` 属性、インラインの `<style>` を使わないため、将来 `style-src 'self'` の CSP を導入しても動く。
- CSS の配信は公開だが、内容は静的で秘密を含まない。
- メールアドレスは画面に出さない方針を維持する(ヘッダーは「ログイン中」のみ)。

## Performance & Scalability

- CSS は 1 ファイル、内容ハッシュの版数付き、`immutable`。2 画面目以降は再取得しない。
- 画像とフォントを読み込まない。

## Migration Strategy

1. 共通 CSS、配信ルート、公開パスを追加(まだ画面は参照しない)
2. 2 つの枠を追加し、`renderAuthLayout` を委譲に変更
3. 機能ごとに画面を移行(認証、フィード、チャット、通知)。各移行でテストを更新
4. 全画面から `<style>` が消えたことを確認

途中の段階でも、旧スタイルと新 CSS が混在するだけで機能は壊れない。
