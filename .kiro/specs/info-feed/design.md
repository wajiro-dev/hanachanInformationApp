# Design Document

## Overview
**Purpose**: ログイン済みのファンが、公式サイト(equal-love.jp)の NEWS と SCHEDULE から取得した、大場花菜さんと＝LOVE全体の情報を確認できるようにする。NEWS は新しい順の「NEWS画面」(`/news`)、SCHEDULE は今日以降の直近の予定から並べる「SCHEDULE画面」(`/schedule`)に分ける。
**Users**: ログイン済みのファンは2つの画面を行き来して閲覧する。運営者は SSM パラメーターで自動取得の有効・無効を切り替え、ログで取得状況を確認する。
**Impact**: サイトの最初のページ(`/`)を、基盤のプレースホルダーから NEWS 画面への転送に置き換える。定期収集用の `FeedStack`(DynamoDB と収集 Lambda)を追加する。

### Goals
- 表示時に外部サイトへアクセスせず、保持済みの取得結果だけで一覧を表示する(収集と表示の分離)
- 取得は運営者の設定した間隔(1日4回以下)で、タイトル・日付・カテゴリ・リンク先だけを対象にする
- NEWS は新しい順、SCHEDULE は今日(日本時間)以降を今日に近い順に表示し、月末の日付が先頭に来ない
- 取得の失敗、形式変更、無効化のいずれでも画面を壊さず、公式サイトへのリンクで代替する

### Non-Goals
- Xを含むSNSの取得・表示、プロフィール、公式リンク集、公式ブログ(Ameba)の取得
- 新着のメール通知(new-post-notification)、AIチャット(ai-chatbot)、認証(auth-cognito)
- 公式サイトの本文・画像の取得と保存、SCHEDULE の月送り(当月のみ取得)や NEWS の複数ページ取得

## Boundary Commitments

### This Spec Owns
- NEWS 画面(`GET /news`)と SCHEDULE 画面(`GET /schedule`)、`GET /` から NEWS 画面への転送、画面間のリンク、各画面の状態表示(通常、0件、取得できていない、無効、エラー)
- 公式サイトの NEWS と SCHEDULE の収集(取得、robots.txt 確認、解析、対象の絞り込み、保存)
- 取得結果と取得状態を保持する DynamoDB テーブル(スキーマの権威)
- 自動取得の有効・無効の切り替えの仕組みと、運営者向け文書(利用条件、有効化前の確認事項)
- 下流が参照する読み取り契約(`FeedReader`、`FeedItem`、`SourceState`)

### Out of Boundary
- ログイン、セッション、アクセス制御(auth-cognito が `/` 以外も含め全ルートに適用)
- 新着の検知、メール送信、通知設定(new-post-notification)
- AIチャットの根拠データの整形(ai-chatbot は `FeedReader` を読むだけ)
- Web アプリの実行環境、CloudFront、Lambda コンテナ(platform-foundation)。ただし `FEED_TABLE_NAME` の環境変数と実行ロールの公開だけは基盤を最小限変更する
- 独自ドメイン、監視アラーム、通知配信

### Allowed Dependencies
- platform-foundation: `FeatureModule`、`ServiceDefinition` / `ServiceRegistry`、`createApp`、`escapeHtml`、共通レイアウト(`views/top-page.ts`)、`resourceName` / `secretsPrefix` / `removalPolicy`(`infra/lib/stage.ts`)、`FoundationStack` の実行ロール
- auth-cognito: `getCurrentUser`(`auth/index.ts` の公開インターフェース経由のみ)
- 依存方向は auth → feed。feed から notification / chatbot への依存を作らない
- 外部: 公式サイト(HTTP GET のみ)、SSM Parameter Store、DynamoDB、EventBridge

### Revalidation Triggers
- `FeedItem` / `SourceState` の形、`META#*` と `ITEM#*` のキー設計、TTL 属性名の変更(new-post-notification、ai-chatbot の再確認)
- 取得間隔の既定値、`firstSeenAt` の意味(最初に取得した時刻)の変更(通知の検知に影響)
- `/`、`/news`、`/schedule` の提供元の変更、`FEED_TABLE_NAME` の必須化(基盤のテストとデプロイ手順に影響)
- 自動取得の既定(無効)や SSM パラメーター名の変更(運営者向け文書の更新)

## Architecture

### Existing Architecture Analysis
- 機能は `FeatureModule`(`register(app, services)`)として `server.ts` の `modules` に追加する。外部サービスは `ServiceDefinition`(`createLocal` / `createAws`)で登録し、`connectionMode` で切り替える
- 認証ゲートは全ルートに適用済みで、公開パスは許可リストのみ。`/` は許可リストにないため、ログイン必須のまま
- CDK は機能単位のスタック。`AuthStack` が `FoundationStack` の出力を一方向に参照する。Lambda のバンドルは `NodejsFunction`(esbuild)を使う
- 基盤の `createFoundationRoutes` が `/` を持つため、本仕様で `/` の提供元を feed に移す(NEWS 画面への転送)

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Browser[Browser] --> CF[CloudFront]
    CF --> WebLambda[Web Lambda container]
    subgraph FoundationStack
        WebLambda
    end
    subgraph FeedStack
        Rule[EventBridge rate rule] --> Collector[Collector Lambda]
        Table[(DynamoDB feed table TTL)]
    end
    WebLambda -->|read only| Table
    Collector -->|read write| Table
    Collector -->|GET robots.txt news schedule| Official[equal-love.jp]
    Collector -->|GetParameter| SSM[SSM Parameter Store]
    Downstream[new-post-notification ai-chatbot] -.->|FeedReader| Table
```

**Architecture Integration**:
- Selected pattern: 定期収集(書き込み)と表示(読み取り専用)を DynamoDB で分離する
- Domain/feature boundaries: `app/src/feed/` に、解析・絞り込み・収集・保存・表示を置く。Web ルートは `FeedReader` だけに依存し、収集コードを import しない。収集 Lambda は `FeedWriter` を使う
- Existing patterns preserved: `FeatureModule`、`ServiceDefinition`、feature-first のディレクトリ、`.js` 拡張子付き相対 import、CDK のスタック分割と一方向参照、`NodejsFunction`
- New components rationale: 収集 Lambda(リクエスト外の定期実行のため)、`FeedStack`(テーブルと収集のライフサイクルを基盤から分けるため)
- Steering compliance: キャッシュは DynamoDB(TTL)、表示時の取得はキャッシュ経由のみ。外部サイトは薄いアダプタ(`SourceAdapter`)で包む。IAM は最小権限(Web は読み取りのみ)

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | Hono(サーバー描画の HTML)、JavaScript なし | NEWS 画面と SCHEDULE 画面の描画 | 既存の `escapeHtml` とレイアウトを再利用 |
| Backend / Services | TypeScript 6.0 系、Node.js 24、`cheerio` 1.2.0、`robots-parser` 3.1.2 | HTML 解析、robots.txt 判定 | `cheerio` と `robots-parser` は収集側のみが import する |
| Data / Storage | DynamoDB(オンデマンド、TTL 属性 `expiresAt`)、`@aws-sdk/client-dynamodb` と `@aws-sdk/lib-dynamodb` 3.1174.0 | 取得結果と取得状態の保持 | 既存の `@aws-sdk/client-ssm` に合わせて固定 |
| Messaging / Events | EventBridge `rate(N hours)` | 収集の起動 | N は 6〜24(CDK コンテキスト `feedIntervalHours`) |
| Infrastructure / Runtime | CDK `FeedStack`、`NodejsFunction`(Node.js 24)、SSM Parameter Store | 収集 Lambda、テーブル、運営者設定 | 既存の `stage.ts` の命名規則に従う |

## File Structure Plan

### Directory Structure
```
app/src/feed/
├── types.ts                  # FeedItem, SourceKind, SourceState, FeedSnapshot, AutoFetchMode(読み取り契約の型)
├── policy.ts                 # 定数: 取得元 URL、保持日数(30)、表示上限(30)、最小試行間隔、バックオフ上限
├── index.ts                  # 公開インターフェース: createFeedModule, FeedReader, 型の再エクスポート
├── reader.ts                 # FeedReader / FeedWriter のインターフェースと feedStoreDefinition(ServiceDefinition)
├── dynamo-store.ts            # DynamoDB 実装(キー設計、TTL、firstSeenAt の if_not_exists)
├── memory-store.ts           # ローカル用のメモリ実装と例示データ(connectionMode=local)
├── service.ts                # FeedSnapshot から画面ごとの FeedViewModel を決める(状態判定、並べ替え、今日以降の絞り込み、上限、期限切れ除外)
├── jst.ts                    # 日本時間の「今日」(YYYY-MM-DD)と日時表記(純粋関数)
├── routes.ts                 # FeatureModule: GET /(→ /news へ 302)、GET /news、GET /schedule
├── views/feed-layout.ts      # 両画面共通: 非公式表示、画面間リンク、出典、取得日時、状態区画、リンク検証、CSS
├── views/item-list.ts        # NEWS / SCHEDULE 共通の項目リスト(項目リンクの描画)
├── views/news-page.ts        # NEWS 画面の項目リスト
├── views/schedule-page.ts    # SCHEDULE 画面の項目リストと、取得範囲(当月のみ)の注記
├── collector/
│   ├── target-filter.ts      # 対象表記の判定(純粋関数)
│   ├── source-adapter.ts     # SourceAdapter インターフェースと共通の検証(リンク形式、日付の実在)
│   ├── news-adapter.ts       # NEWS の HTML 解析
│   ├── schedule-adapter.ts   # SCHEDULE の HTML 解析(見出しの年月 + 日セル)
│   ├── http-fetcher.ts       # User-Agent、タイムアウト、サイズ上限、同一ホスト確認、robots.txt 確認
│   ├── backoff.ts            # 次回試行時刻の計算(純粋関数)
│   ├── run-collection.ts     # 収集の手順(依存を注入。gate、間隔保護、robots、取得、解析、保存、状態更新)
│   ├── flags.ts              # SSM から有効・無効と連絡先を読む(キャッシュなし)
│   └── handler.ts            # Lambda エントリーポイント(AWS の依存を組み立てて run-collection を呼ぶ)
app/test/feed/                # src と同じ構成。fixtures/ に NEWS と SCHEDULE の最小 HTML
infra/lib/feed-stack.ts       # DynamoDB、収集 Lambda、EventBridge ルール、読み取り権限の付与
infra/test/feed-stack.test.ts # テンプレートの検証
docs/feed/operations.md       # 運営者向け: 利用条件、有効化前の確認事項、切り替え手順、ログの見方
```

### Modified Files
- `app/src/http/routes.ts` — `/` を削除する(`/healthz` のみ残す)。`/`(NEWS 画面への転送)は feed が提供する
- `app/src/views/top-page.ts` — `renderTopPage(user, mainContent)` に変更し、`main` の内容を呼び出し側から受け取る。非公式表示とアカウントバーは維持する(`feed-layout.ts` が利用する)
- `app/src/server.ts` — `createFeedModule` を作り、`modules` に追加する(`[auth.module, feed.module]`)
- `app/src/config/schema.ts` / `load-config.ts` — `AwsSettings` に `feedTableName` を追加し、`CONNECTION_MODE=aws` では `FEED_TABLE_NAME` を必須にする
- `app/package.json` — `cheerio`、`robots-parser`、`@aws-sdk/client-dynamodb`、`@aws-sdk/lib-dynamodb` を追加する
- `infra/lib/foundation-stack.ts` — Lambda の環境変数 `FEED_TABLE_NAME`(`resourceName(stage, 'feed')`)と、公開プロパティ `executionRole` を追加する
- `infra/lib/stage.ts` / `infra/bin/infra.ts` — `feedStackName` と `FeedStack` の追加(`feedIntervalHours` のコンテキスト検証を含む)
- `app/test/http/app.test.ts`、`app/test/views/top-page.test.ts`、`app/test/auth/*` の `/` を使う箇所、`app/test/config/load-config.test.ts`、`infra/test/foundation-stack.test.ts` — 上記の変更に追従する

## System Flows

### 収集の手順

```mermaid
sequenceDiagram
    participant EB as EventBridge
    participant C as Collector
    participant S as SSM
    participant T as DynamoDB
    participant O as equal-love.jp
    EB->>C: 起動
    C->>S: auto-fetch-enabled と contact を取得
    alt 無効、または contact なし
        C->>T: META gate を disabled で保存
        C-->>EB: 終了(外部アクセスなし)
    else 有効
        C->>T: META gate を enabled で保存し、各 META source を取得
        C->>O: GET robots.txt
        loop news と schedule(各1回)
            alt 次回試行時刻より前、または最終試行から短い、または robots が禁止
                C-->>C: その情報源を飛ばす
            else 取得する
                C->>O: GET ページ
                C->>C: 解析して絞り込む
                alt 読み取れた項目が0件、または取得失敗
                    C->>T: META source を失敗として更新(項目は更新しない)
                else 成功
                    C->>T: ITEM を upsert し META source を成功として更新
                end
            end
        end
    end
```

- 情報源ごとに独立して成否と再試行間隔を持つ。片方の失敗がもう片方の更新を妨げない
- 項目単位の読み取り失敗は、その項目だけを捨てて警告ログに残す(他の項目は保存する)
- 「読み取れた項目」は絞り込み前の件数で数える。絞り込みの結果が0件でも、形式変更とは扱わない

### 表示の状態(NEWS 画面と SCHEDULE 画面で共通)

```mermaid
stateDiagram-v2
    [*] --> Read
    Read --> Error: DynamoDB の読み取りに失敗
    Read --> Disabled: gate が disabled、または未記録
    Read --> NoData: 有効で、この画面の情報源に成功実績なし
    Read --> Empty: 成功実績ありで表示対象0件
    Read --> Items: 表示対象あり
    Items --> Items: 直近の取得が失敗なら失敗の注記を付ける
```

- 表示対象は画面ごとに異なる。NEWS 画面は NEWS の全項目(新しい順、上限30件)。SCHEDULE 画面は SCHEDULE のうち日付が今日(日本時間)以降の項目(今日に近い順、上限30件)
- 取得状態(`NoData`、取得日時、失敗の注記)も画面ごとの情報源(`META#news` / `META#schedule`)で判定する。片方の取得失敗がもう片方の画面に影響しない
- SCHEDULE は当月分だけを取得するため、月末は今日以降の予定が少なくなる、または0件になる。この制約は画面に常時注記する(要件 8.8)

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | ログイン済みなら NEWS を表示 | FeedRoutes、FeedService、FeedLayout、NewsPage | `GET /news` | 表示の状態 |
| 1.2 | 未ログインでは内容を出さない | 既存の認証ゲート(`/news`、`/schedule` は許可リスト外) | `createAuthGate` | — |
| 1.3 | 表示不可でも画面を壊さない | FeedService、FeedLayout(Error / NoData / Disabled) | `FeedViewModel.kind` | 表示の状態 |
| 1.4 | スマートフォンで読める | FeedLayout | viewport と単一カラムの CSS | — |
| 1.5 | トップを開くと NEWS 画面 | FeedRoutes(`/` を `/news` へ 302)、`routes.ts` の `/` 削除 | `GET /` | — |
| 1.6 | 2画面の相互リンク | FeedLayout(ナビゲーション) | `renderFeedLayout` | — |
| 2.1 | NEWS は NEWS 画面、SCHEDULE は SCHEDULE 画面の取得元 | NewsAdapter、ScheduleAdapter、`policy.ts`、FeedService(`source` で画面ごとに分ける) | `SourceAdapter`、`buildViewModel` | 収集の手順 |
| 2.2 | 保持するのは4項目だけ | `SourceAdapter` の出力型、DynamoDbFeedStore | `ParsedItem`、`FeedItem` | 収集の手順 |
| 2.3 | 本文・画像は扱わない | NewsAdapter、ScheduleAdapter(項目の4要素のみ抽出)、FeedLayout | `ParsedItem` | — |
| 2.4 | 「※」の対象に大場花菜があれば対象 | TargetFilter | `isTargetTitle` | 収集の手順 |
| 2.5 | 「※＝LOVE」は対象 | TargetFilter | `isTargetTitle` | 収集の手順 |
| 2.6 | 「※」なしはグループ全体として対象 | TargetFilter | `isTargetTitle` | 収集の手順 |
| 2.7 | 他メンバーのみは除外 | TargetFilter | `isTargetTitle` | 収集の手順 |
| 2.8 | 「※」より後ろだけで判定 | TargetFilter | `isTargetTitle` | — |
| 2.9 | 読み取れない項目は表示せず記録 | SourceAdapter 共通検証、run-collection | `feed.item.unreadable` ログ | 収集の手順 |
| 3.1 | NEWS を日付の新しい順 | FeedService | `buildViewModel(snapshot, "news", now)` | 表示の状態 |
| 3.2 | タイトル・日付・カテゴリ・リンクを表示 | NewsPage | `FeedViewModel` | — |
| 3.3 | 選択で公式の元ページを別タブで表示 | NewsPage、SchedulePage(`href` は検証済みの公式 URL、`target="_blank"`、`rel=noopener noreferrer`) | `isOfficialDetailUrl` | — |
| 3.4 | 出典と直近の取得日時を表示(NEWS) | FeedService、FeedLayout | `lastFetchedAt` | — |
| 3.5 | 表示件数の上限(NEWS) | FeedService、`policy.ts`(`MAX_DISPLAY_ITEMS`) | `buildViewModel` | — |
| 3.6 | NEWS 0件の表示と NEWS へのリンク | FeedLayout(Empty) | `FeedViewModel.kind = empty` | 表示の状態 |
| 3.7 | 同じリンクの重複を出さない(NEWS) | DynamoDbFeedStore(キーが URL) | `ITEM#{url}` | — |
| 4.1 | 表示時に外部アクセスしない | FeedRoutes は `FeedReader` のみに依存 | `FeedReader` | 表示の状態 |
| 4.2 | 1日4回を超えない | CDK の `feedIntervalHours`(下限6)、run-collection の最小間隔保護 | `MIN_ATTEMPT_GAP_MS` | 収集の手順 |
| 4.3 | 情報源ごとに最小回数 | HttpFetcher、run-collection(各1回、リトライなし) | `fetchPage` | 収集の手順 |
| 4.4 | 連絡先を含む識別情報 | HttpFetcher、flags(`feed/contact`) | User-Agent | 収集の手順 |
| 4.5 | 保持期間後に削除 | DynamoDbFeedStore(`expiresAt`)、FeedService(期限切れ除外) | TTL | — |
| 4.6 | robots が禁止なら取得しない | HttpFetcher(`robots-parser`)、run-collection | `isAllowed` | 収集の手順 |
| 5.1 | 有効・無効を切り替えられる | flags(SSM `feed/auto-fetch-enabled`) | `readAutoFetchMode` | 収集の手順 |
| 5.2 | 無効時は外部アクセスせずリンクを表示 | run-collection、FeedService、FeedLayout(Disabled) | `META#gate` | 収集の手順 / 表示の状態 |
| 5.3 | 無効化後は取得しない | run-collection(実行ごとに SSM を再読み取り) | `readAutoFetchMode` | 収集の手順 |
| 5.4 | 個人利用の範囲に限る運用前提を文書化 | `docs/feed/operations.md` | — | — |
| 5.5 | 有効化前の確認事項を文書化 | `docs/feed/operations.md` | — | — |
| 6.1 | 失敗は記録し表示に影響させない | run-collection、`META#source` | `feed.fetch.failed` ログ | 収集の手順 |
| 6.2 | 失敗時は直近の成功結果を最終取得日時とともに表示 | FeedService、FeedLayout(失敗の注記) | `lastFetchedAt` | 表示の状態 |
| 6.3 | 成功結果がなければ未取得の旨と、画面に対応する公式ページへのリンク | FeedService、FeedLayout(NoData) | `FeedViewModel.kind = no_data` | 表示の状態 |
| 6.4 | 形式が想定と異なれば更新せず記録 | run-collection | `feed.parse.empty` ログ、status `parse_error` | 収集の手順 |
| 6.5 | 連続失敗で間隔を広げる | Backoff、run-collection | `nextAttemptAt` | 収集の手順 |
| 7.1 | 非公式サイトである旨を両画面に表示 | FeedLayout、共通レイアウト | — | — |
| 7.2 | 出典を近くに表示 | FeedLayout | — | — |
| 7.3 | SNS から取得しない | `policy.ts` の取得元は公式サイトの2件のみ。`http-fetcher.ts` は同一ホストだけ許可 | `ALLOWED_HOST` | — |
| 7.4 | 本文・画像を転載しない | `SourceAdapter` の出力型、NewsPage、SchedulePage | `ParsedItem` | — |
| 7.5 | 私的情報や誤解を招く表現を追加しない | FeedLayout(固定の文言のみ。項目はタイトルをそのまま表示) | — | — |
| 7.6 | 情報源ごとの利用条件を文書に記録 | `docs/feed/operations.md` | — | — |
| 8.1 | 今日以降の予定を今日に近い順に表示 | FeedService(今日以降で絞り、日付の昇順)、`jst.ts` | `buildViewModel(snapshot, "schedule", now)`、`todayJst` | 表示の状態 |
| 8.2 | 過去の予定を表示しない | FeedService(`date >= 今日` のみ) | `buildViewModel` | 表示の状態 |
| 8.3 | タイトル・日付・カテゴリ・リンクを表示 | SchedulePage | `FeedViewModel` | — |
| 8.4 | 選択で公式の元ページを別タブで表示 | SchedulePage | `isOfficialDetailUrl` | — |
| 8.5 | 出典と直近の取得日時を表示(SCHEDULE) | FeedService、FeedLayout | `lastFetchedAt` | — |
| 8.6 | 表示件数の上限(今日から遠いものから省く) | FeedService、`policy.ts`(`MAX_DISPLAY_ITEMS`) | `buildViewModel` | — |
| 8.7 | 予定0件の表示と SCHEDULE へのリンク | FeedLayout(Empty) | `FeedViewModel.kind = empty` | 表示の状態 |
| 8.8 | 取得範囲が当月のみである旨を表示 | SchedulePage(常時注記) | — | 表示の状態 |
| 8.9 | 同じリンクの重複を出さない | DynamoDbFeedStore(キーが URL) | `ITEM#{url}` | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| FeedStore(`FeedReader` / `FeedWriter`) | Data | 取得結果と状態の保持と読み取り | 2.2, 3.7, 4.1, 4.5, 8.9 | DynamoDB (P0) | Service, State |
| TargetFilter | Collector | 対象表記の判定 | 2.4–2.8 | なし | Service |
| SourceAdapter(News / Schedule) | Collector | HTML から項目を読み取る | 2.1–2.3, 2.9, 7.4 | cheerio (P0) | Service |
| HttpFetcher | Collector | 礼儀正しい取得と robots 確認 | 4.3, 4.4, 4.6, 7.3 | robots-parser (P0)、公式サイト (P0) | Service |
| runCollection | Collector | 収集の手順と状態更新 | 2.9, 4.2, 5.2, 5.3, 6.1, 6.4, 6.5 | FeedWriter (P0)、HttpFetcher (P0)、flags (P0) | Batch |
| Collector handler / flags | Collector | AWS 依存の組み立てと運営者設定の読み取り | 4.4, 5.1, 5.3 | SSM (P0)、DynamoDB (P0) | Batch |
| FeedService | Web | 画面(情報源)ごとの表示状態の決定 | 1.3, 3.1, 3.4, 3.5, 6.2, 6.3, 8.1, 8.2, 8.5, 8.6 | FeedReader (P0) | Service |
| FeedRoutes / NewsPage / SchedulePage / FeedLayout | Web | `/`、`/news`、`/schedule` のルートと HTML | 1.1, 1.4, 1.5, 1.6, 3.2, 3.3, 3.6, 7.1, 7.2, 7.5, 8.3, 8.4, 8.7, 8.8 | FeedService (P0)、`getCurrentUser` (P0) | API |
| FeedStack | Infra | テーブル、収集 Lambda、スケジュール、権限 | 4.2, 4.5, 5.1 | FoundationStack の実行ロール (P0) | — |

### Data

#### FeedStore

| Field | Detail |
|-------|--------|
| Intent | 取得結果(項目)と取得状態を保持し、読み取りと書き込みの契約を分ける |
| Requirements | 2.2, 3.7, 4.1, 4.5, 8.9 |

**Responsibilities & Constraints**
- 項目の主キーはリンク先の URL。同じ URL は上書き(重複しない)。`firstSeenAt` は初回のみ設定(`if_not_exists`)、`lastSeenAt` と `expiresAt` は取得のたびに更新
- 保持するのはタイトル・日付・カテゴリ・リンク先と、管理用の時刻だけ。本文・画像の属性は定義しない
- Web アプリは `FeedReader` だけを、収集 Lambda は `FeedWriter` を使う。IAM も Web は `GetItem` / `Query` のみ

**Dependencies**
- Outbound: DynamoDB — 保持(P0)

**Contracts**: Service [x] / State [x]

##### Service Interface
```typescript
export type SourceKind = 'news' | 'schedule';
export type AutoFetchMode = 'enabled' | 'disabled';
export type FetchStatus = 'ok' | 'failed' | 'parse_error' | 'robots_blocked' | 'never';

export interface FeedItem {
  readonly url: string;          // https://equal-love.jp/(news|schedule)/detail/{数字}
  readonly title: string;
  readonly date: string;         // YYYY-MM-DD
  readonly category: string;
  readonly source: SourceKind;
  readonly firstSeenAt: string;  // ISO 8601。最初に取得した時刻(通知の検知用)
  readonly lastSeenAt: string;   // ISO 8601
}

export interface SourceState {
  readonly source: SourceKind;
  readonly status: FetchStatus;
  readonly lastAttemptAt: string | undefined;
  readonly lastSuccessAt: string | undefined;
  readonly consecutiveFailures: number;
  readonly nextAttemptAt: string | undefined;
}

export interface FeedSnapshot {
  readonly mode: AutoFetchMode | undefined;     // 未記録は undefined
  readonly items: readonly FeedItem[];          // 期限切れを含まない
  readonly sources: readonly SourceState[];
}

export interface FeedReader {
  readSnapshot(now: Date): Promise<FeedSnapshot>;
}

export interface ParsedItem {
  readonly url: string;
  readonly title: string;
  readonly date: string;
  readonly category: string;
}

export interface FeedWriter {
  readSources(): Promise<readonly SourceState[]>;
  putGate(mode: AutoFetchMode, checkedAt: Date): Promise<void>;
  upsertItems(source: SourceKind, items: readonly ParsedItem[], seenAt: Date): Promise<void>;
  putSourceState(state: SourceState): Promise<void>;
}
```
- Preconditions: `ParsedItem.url` は公式の詳細ページ形式に一致済み、`date` は実在する日付
- Postconditions: `upsertItems` 後、同じ `url` の項目は1件。`expiresAt = seenAt + 保持日数(30)`
- Invariants: `readSnapshot` は `expiresAt <= now` の項目を返さない(TTL の削除遅延への対策)

##### State Management(物理キー)
| 種別 | `pk` | `sk` | 属性 |
|------|------|------|------|
| 項目 | `FEED#official` | `ITEM#{url}` | `title`、`date`、`category`、`source`、`firstSeenAt`、`lastSeenAt`、`expiresAt`(epoch 秒) |
| 取得状態 | `FEED#official` | `META#news` / `META#schedule` | `status`、`lastAttemptAt`、`lastSuccessAt`、`consecutiveFailures`、`nextAttemptAt` |
| ゲート | `FEED#official` | `META#gate` | `mode`、`checkedAt` |

- 表示は `pk` の Query 1回(項目は最大でも数十件)で全件を取得し、画面ごとにアプリ側で絞り込み・並べ替える。GSI は設けない。SCHEDULE の過去の予定は、TTL まで保持するが表示しない
- `META#*` には `expiresAt` を付けない
- ローカルは `memory-store.ts`(`connectionMode=local`)。`mode: enabled` と、架空であることを明記した例示項目(NEWS と、今日を基準にした SCHEDULE)を返す

### Collector

#### TargetFilter

| Field | Detail |
|-------|--------|
| Intent | タイトルの対象表記から、新着情報の対象か判定する |
| Requirements | 2.4, 2.5, 2.6, 2.7, 2.8 |

##### Service Interface
```typescript
export function isTargetTitle(title: string): boolean;
```
- 手順: タイトルを NFKC 正規化 → 最初の `※` の位置を探す → なければ `true`(グループ全体向け) → `※` より後ろを `、` `,` `・` `/` 空白で分割 → トークンのいずれかが `大場花菜` または `=LOVE` と完全一致すれば `true`、それ以外は `false`
- タイトル本文中の名称は判定に使わない(`※` より前は見ない)
- Invariants: 純粋関数。入力に依存する副作用なし

#### SourceAdapter(NewsAdapter / ScheduleAdapter)

| Field | Detail |
|-------|--------|
| Intent | 取得元ごとの HTML を `ParsedItem` に変換する。情報源の追加はアダプタの追加で行う |
| Requirements | 2.1, 2.2, 2.3, 2.9, 7.4 |

##### Service Interface
```typescript
export interface ParseIssue {
  readonly reason: 'missing_title' | 'missing_date' | 'invalid_date' | 'missing_link' | 'invalid_link';
  readonly hint: string;   // 診断用の短い文字列(本文は含めない)
}

export interface ParseResult {
  readonly items: readonly ParsedItem[];
  readonly issues: readonly ParseIssue[];
}

export interface SourceAdapter {
  readonly kind: SourceKind;
  readonly url: string;                     // 取得するページ(policy.ts の定数)
  parse(html: string): ParseResult;
}
```
- NEWS: `ul.infoList li a[href]` を項目とし、`p.date` からカテゴリ(`span[class^=cat]` のテキスト)と日付(`YYYY.MM.DD`)、`p.tit` からタイトルを取る
- SCHEDULE(当月のみ。月送りの取得はしない): `.calendarHeader .year` / `.month` から年月を取り、`.calendarBody .cell` の `span.date` を日として、セル内の `a[href]` ごとに `span.cat` と `span.tit` を取る。日付は `YYYY-MM-DD` に組み立て、実在しなければ `invalid_date`
- 共通検証: `href` は `^/(news|schedule)/detail/\d+$` に一致し、種別が取得元と一致するときだけ受け入れる。絶対 URL は `https://equal-love.jp` を前置して作る。読み取れない項目は `issues` に入れ、`items` に含めない
- 本文・画像の要素は読まない(取得対象の4要素以外を `ParsedItem` に載せない)

#### HttpFetcher

| Field | Detail |
|-------|--------|
| Intent | 運営者を特定できる User-Agent で、同一ホストのページと robots.txt を安全に取得する |
| Requirements | 4.3, 4.4, 4.6, 7.3 |

##### Service Interface
```typescript
export type FetchOutcome =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly reason: 'network' | 'timeout' | 'http_error' | 'too_large' | 'redirect_off_host'; readonly status?: number };

export interface HttpFetcher {
  fetchPage(url: string): Promise<FetchOutcome>;
  isAllowed(url: string): Promise<boolean>;   // robots.txt を実行ごとに1回取得して判定
}

export function createHttpFetcher(options: { readonly contact: string; readonly fetchImpl?: typeof fetch }): HttpFetcher;
```
- User-Agent: `hanachan-fan-site-feed/1.0 (+{contact})`。`contact` は SSM の `feed/contact`
- タイムアウト 10 秒、応答サイズ上限 2 MB、リダイレクトは同一ホスト(`equal-love.jp`)内のみ最大2回。リトライはしない(失敗は次回の定期実行で扱う)
- `robots.txt` が取得できない(404 を含む)場合は、禁止なしとして扱う。ネットワーク失敗や 5xx の場合は、保守的にその回は取得しない(`isAllowed` が `false`)
- 取得元は `policy.ts` の2 URL だけ。SNS ホストを指定できる経路を設けない

#### runCollection

| Field | Detail |
|-------|--------|
| Intent | 収集1回分の手順と、情報源ごとの状態更新を行う |
| Requirements | 2.9, 4.2, 5.2, 5.3, 6.1, 6.4, 6.5 |

**Contracts**: Batch [x]

##### Batch / Job Contract
- Trigger: EventBridge `rate(N hours)`(N は 6〜24)。手動実行も可
- Input / validation: 依存を注入する(`now`、`FeedWriter`、`HttpFetcher` の生成関数、`readAutoFetchMode`、`readContact`、`SourceAdapter[]`、`logger`)
- Output / destination: DynamoDB(項目、`META#*`)と、構造化ログ
- Idempotency & recovery: 項目は URL をキーに upsert。途中で失敗しても、情報源ごとの状態は独立。同じ実行を再実行しても、最小試行間隔の保護(最終試行から `6時間 - 5分` 未満なら飛ばす)で外部アクセスは増えない
- 手順の詳細:
  1. `readAutoFetchMode` が `enabled` でなければ、`putGate('disabled')` して終了(外部アクセスなし)。SSM の読み取り失敗も無効扱い
  2. `contact` が未設定なら `putGate('disabled')` して終了し、`feed.contact.missing` を警告ログに出す
  3. `putGate('enabled')`。`readSources()` で各状態を取得
  4. 各情報源について、`nextAttemptAt` が未来、または `lastAttemptAt` が最小間隔より新しければ飛ばす
  5. `isAllowed` が `false` なら状態を `robots_blocked`(失敗回数は増やさない)にして飛ばす
  6. `fetchPage` が失敗なら `failed`。成功したら `parse` し、`items` が0件なら `parse_error`(項目は更新しない)、1件以上なら `isTargetTitle` で絞り込んで `upsertItems` し `ok`(`consecutiveFailures = 0`)
  7. `failed` と `parse_error` は `consecutiveFailures` を1増やし、`nextAttemptAt = now + 間隔 × 2^失敗回数`(上限24時間)にする
- ログのキー: `feed.fetch.ok`(取得件数、対象件数、除外件数)、`feed.fetch.failed`、`feed.parse.empty`、`feed.item.unreadable`(理由とヒントのみ)、`feed.robots.blocked`、`feed.contact.missing`

#### Collector handler / flags
- `flags.ts`: `readAutoFetchMode` は `{secretsPrefix}feed/auto-fetch-enabled` を `GetParameter`(キャッシュなし)で読み、値が `true` のときだけ `enabled`。それ以外(未設定、エラー)は `disabled`。`readContact` は `feed/contact`
- `handler.ts`: 環境変数 `FEED_TABLE_NAME`、`SECRETS_PARAMETER_PREFIX`、`FEED_INTERVAL_HOURS` を `zod` で検証し、依存を組み立てて `runCollection` を呼ぶ。検証に失敗したらエラー終了(Lambda のエラーとして記録される)

### Web

#### FeedService

| Field | Detail |
|-------|--------|
| Intent | `FeedSnapshot` から、画面(情報源)ごとの表示状態を決める純粋関数 |
| Requirements | 1.3, 3.1, 3.4, 3.5, 6.2, 6.3, 8.1, 8.2, 8.5, 8.6 |

##### Service Interface
```typescript
export type FeedViewModel =
  | { readonly kind: 'items'; readonly items: readonly FeedItem[]; readonly lastFetchedAt: string; readonly lastFetchFailed: boolean }
  | { readonly kind: 'empty'; readonly lastFetchedAt: string; readonly lastFetchFailed: boolean }
  | { readonly kind: 'no_data' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'error' };

export function buildViewModel(snapshot: FeedSnapshot, source: SourceKind, now: Date): FeedViewModel;
export function loadFeedView(reader: FeedReader, source: SourceKind, now: Date): Promise<FeedViewModel>;
export function todayJst(now: Date): string;   // jst.ts: 'YYYY-MM-DD'(Asia/Tokyo)
```
- `loadFeedView` は `readSnapshot` の例外を捕まえて `error` にする(ログは出す)
- 状態の決定: `mode` が `enabled` 以外(未記録を含む) → `disabled`。指定した `source` の `lastSuccessAt` がない → `no_data`。それ以外で表示対象0件 → `empty`、1件以上 → `items`
- `source === 'news'`: `source` が `news` の項目を `date` の降順(同日は `firstSeenAt` の降順)に並べ、先頭から `MAX_DISPLAY_ITEMS`(30)件
- `source === 'schedule'`: `source` が `schedule` の項目のうち `date >= todayJst(now)` のものを `date` の昇順(同日は `url` の昇順)に並べ、先頭(今日に近い側)から `MAX_DISPLAY_ITEMS`(30)件。今日より前の項目は保持していても表示しない
- `lastFetchedAt`: 指定した `source` の `lastSuccessAt`。`lastFetchFailed`: 指定した `source` の `status` が `failed` または `parse_error`
- 日付は `YYYY-MM-DD` の文字列比較で足りる(タイムゾーン変換は `todayJst` だけ)

#### FeedRoutes / NewsPage / SchedulePage / FeedLayout

| Field | Detail |
|-------|--------|
| Intent | `/`(転送)、`/news`、`/schedule` を HTML として返す |
| Requirements | 1.1, 1.4, 1.5, 1.6, 3.2, 3.3, 3.6, 7.1, 7.2, 7.5, 8.3, 8.4, 8.7, 8.8 |

##### API Contract
| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | `/` | なし(ログイン済みのセッション) | 302 `/news` | 未ログインは認証ゲートが 302(`/login`) |
| GET | `/news` | 同上 | 200 `text/html`(NEWS 画面) | 未ログインは同上。読み取り失敗でも 200 で `error` 区画を表示 |
| GET | `/schedule` | 同上 | 200 `text/html`(SCHEDULE 画面) | 同上 |

- 共通(`views/feed-layout.ts`): 非公式サイトである旨、画面間のナビゲーション(NEWS / SCHEDULE。現在の画面を示す)、出典(公式サイト)、`items` と `empty` では最終取得日時、`lastFetchFailed` なら「最新の取得に失敗しています」の注記
- 状態ごとの区画: `items` は一覧(タイトル、日付、カテゴリ、リンク)。`empty` は該当なしの旨と、その画面に対応する公式ページ(NEWS 画面は NEWS、SCHEDULE 画面は SCHEDULE)へのリンク。`no_data` は未取得の旨と同じリンク。`disabled` は公式の NEWS と SCHEDULE へのリンク。`error` は表示できない旨と同じリンク
- SCHEDULE 画面は、状態にかかわらず「表示している予定は公式サイトの当月分のみです。翌月以降の予定は含みません」の注記を表示する
- `href` は `isOfficialDetailUrl`(`policy.ts`)で検証し、通らない項目は描画しない。テキストは `escapeHtml`、外部リンク(項目、出典、公式ページへの案内を含む公式サイトへのすべてのリンク)は `target="_blank"` と `rel="noopener noreferrer"` を付けて別タブで開く(共通の `externalLink` を通す)
- 日時は `Asia/Tokyo` の表記で描画する。`<meta name="viewport">` と、1カラムの CSS(`<style>` を `<head>` に1つ。外部読み込みなし)でスマートフォン幅に対応する

### Infra

#### FeedStack

| Field | Detail |
|-------|--------|
| Intent | 取得結果のテーブル、収集 Lambda、定期起動、権限をまとめる |
| Requirements | 4.2, 4.5, 5.1 |

- `dynamodb.Table`: 名前 `resourceName(stage, 'feed')`、`pk` と `sk`(文字列)、オンデマンド、TTL 属性 `expiresAt`、`removalPolicy(stage)`
- `NodejsFunction`: エントリー `app/src/feed/collector/handler.ts`、Node.js 24、メモリ 256 MB、タイムアウト 60 秒、ログ保持1か月。環境変数 `FEED_TABLE_NAME`、`SECRETS_PARAMETER_PREFIX`、`FEED_INTERVAL_HOURS`。権限はテーブルの読み書きと、`secretsPrefix(stage)` 配下のうち `feed/*` の `ssm:GetParameter` のみ
- `events.Rule`: `Schedule.rate(Duration.hours(N))`。`feedIntervalHours` は整数で 6 以上 24 以下(範囲外は合成時にエラー)
- Web の実行ロール(`FoundationStack.executionRole`)に `table.grantReadData` を付与する(書き込み権限は付けない)

## Data Models

### Domain Model
- 集約は「項目」(URL で同一性を持つ値)と「情報源の取得状態」。ゲート(有効・無効)は収集の入口の記録
- 不変条件: 項目の `date` は実在する日付、`url` は公式の詳細ページ形式、項目に本文・画像を持たない
- 対象判定は保存前に行う(対象外の項目は保存しない)

### Data Contracts & Integration
- 下流(new-post-notification)は `FeedReader.readSnapshot` が返す `items` の `firstSeenAt` で新着を検知する。`firstSeenAt` は項目が最初に保存された時刻で、再取得では変わらない
- 時刻は ISO 8601(UTC)、日付は `YYYY-MM-DD`(日本時間の公式サイトの日付をそのまま保持)

## Error Handling

### Error Strategy
- 収集の失敗は表示に伝播させない。状態を `META#*` に記録し、既存の項目(TTL まで)を残す
- 表示の失敗は、画面全体を 5xx にせず `error` 区画に置き換える(`createErrorHandler` に到達させない)

### Error Categories and Responses
- **外部サイト**: ネットワーク失敗・タイムアウト・HTTP エラー・サイズ超過 → `failed` + バックオフ。0件解析 → `parse_error` + バックオフ。robots が禁止 → `robots_blocked`(取得しない)
- **項目単位**: 読み取れない項目 → 捨てて `feed.item.unreadable`(他の項目は保存)
- **設定**: SSM の取得失敗・値の欠落 → 無効扱い。`contact` なし → 取得せず警告ログ
- **保存**: DynamoDB の書き込み失敗 → 情報源を `failed` 扱いにし、Lambda はエラーを記録して終了する(再実行は次回の定期実行)

### Monitoring
- 収集 Lambda と Web の構造化ログ(pino 形式、上記のキー)を CloudWatch Logs で確認する。アラームは本仕様では設けない(運営者向け文書にログの検索例を記載する)

## Testing Strategy

### Unit Tests
- `target-filter`: `※大場花菜、山本杏奈`(含む)、`※＝LOVE` と `※=LOVE`(全角半角)、`※齋藤樹愛羅`(除外)、`※` なし(対象)、タイトル本文に「大場花菜」があり `※` の対象が他メンバーのみ(除外)(2.4〜2.8)
- `news-adapter`: 実 HTML 由来の最小フィクスチャで、カテゴリ・日付・タイトル・リンクの読み取り。日付なし・リンク形式不正の項目が `issues` に入り `items` に入らないこと(2.1〜2.3、2.9)
- `schedule-adapter`: 日セルから `YYYY-MM-DD` を組み立て、同じ日の複数項目、項目なしの日、存在しない日付の拒否(2.1、2.9)
- `backoff`: 失敗回数ごとの次回試行時刻と24時間の上限(6.5)
- `service.buildViewModel`(NEWS): `disabled` / `no_data` / `empty` / `items` の判定、日付降順、30件上限、情報源ごとの `lastFetchedAt`、失敗の注記(1.3、3.1、3.4〜3.6、5.2、6.2、6.3)
- `service.buildViewModel`(SCHEDULE): 今日(日本時間)の予定を含み昨日以前を除く、今日に近い昇順、同日は `url` 順、30件上限は今日から遠いものを省く、全件が過去なら `empty`、NEWS の失敗が SCHEDULE 画面に影響しない(8.1、8.2、8.5〜8.7)
- `jst.todayJst`: UTC 15:00 を境に日本時間の日付が変わること、月末と年末の境界(8.1、8.2)

### Integration Tests
- `run-collection`(フェイクの `HttpFetcher` / `FeedWriter`): 無効時に外部アクセスが0回、成功時に絞り込み後の項目だけが保存される、0件解析で項目が更新されず `parse_error` になる、robots が禁止なら取得しない、連続失敗で `nextAttemptAt` が延びる、最小間隔内の再実行で取得しない(2.9、4.2、4.6、5.3、6.1、6.4、6.5)
- `http-fetcher`(フェイクの `fetch`): User-Agent に連絡先が含まれる、同一ホスト外へのリダイレクトを拒否、サイズ上限、robots.txt の 404 は許可・5xx は不許可(4.3、4.4、4.6、7.3)
- `dynamodb-store`(`@aws-sdk` のモック): 同じ URL を2回 upsert して1件のまま、`firstSeenAt` が変わらない、`expiresAt` の付与、期限切れ項目が `readSnapshot` に出ない(3.7、4.5)
- `GET /` `/news` `/schedule`(`createApp` + メモリストア): `/` が `/news` へ 302、`/news` と `/schedule` で一覧と相互リンクが表示される、SCHEDULE 画面に当月のみの注記が常に出る、`FeedReader` が例外でも 200 で `error` 区画、基盤の `/healthz` は影響を受けない。未ログインは既存のゲートのテストで 302 を確認(1.1〜1.3、1.5、1.6、8.8)
- `infra/test/feed-stack.test.ts`: テーブルの TTL 属性、`rate` の範囲検証(5 はエラー)、Lambda の IAM(書き込みは収集のみ、Web ロールは読み取りのみ)(4.2、4.5)

### E2E/UI Tests
- ローカル(`docker compose up`)でログイン後に `/` を開くと NEWS 画面になり、例示データの一覧、非公式表示、出典、取得日時が表示される。ナビゲーションで SCHEDULE 画面へ移動でき、今日以降の予定が近い順に並ぶ(1.1、1.5、1.6、7.1、7.2、8.1)
- 幅 375px で両画面の一覧が横スクロールなしに読める(1.4)
- 実運用の疎通は、運営者が `feed/auto-fetch-enabled=true` と `feed/contact` を設定して手動で収集 Lambda を1回実行し、`/news` と `/schedule` を確認する(運営者向け文書の手順。自動テストでは公式サイトにアクセスしない)

## Security Considerations
- 外部由来のタイトルとカテゴリは常に `escapeHtml` を通す。リンクは検証済みの公式 URL だけを `href` にする(`javascript:` などを通さない)
- 収集 Lambda の取得先は2 URL と robots.txt に固定し、リダイレクトも同一ホストに限る(SSRF の経路を作らない)
- 連絡先は SSM から読み、リポジトリとログに値を出さない。Web の IAM は DynamoDB の読み取りのみ
- 自動取得は既定で無効。許可が未取得の情報源であるため、公開・共有の前に許可の取得か無効化が必要であることを運営者向け文書に明記する

## Performance & Scalability
- 画面表示は Query 1回(項目は数十件)。取得は1日4回以下。DynamoDB はオンデマンドで、想定規模ではコストは最小

## Supporting References
- 調査の詳細(HTML 構造、ライブラリ選定、代替案の比較)は `research.md` を参照
