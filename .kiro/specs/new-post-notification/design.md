# Design Document

## Overview
**Purpose**: info-feed が保持する公式サイトの NEWS と SCHEDULE の取得結果から、毎朝日本時間の7時に1回、NEWS の新着(前回の7時以降に検知したものすべて)とその日(日本時間)の予定を確認し、通知を ON にしているユーザーへ、項目1件につき1通のメールを SES で送る。ユーザーは通知設定画面で ON/OFF を切り替え、メール内のリンクからログインせずに配信を停止できる。
**Users**: ログイン済みのファンは、通知設定画面(`/notifications`)で設定し、メールの配信停止リンク(`/unsubscribe`)から停止する。運営者は SSM パラメーターで通知の有効・無効を切り替え、ログで送信状況を確認する。
**Impact**: 通知用の `NotificationStack`(DynamoDB、検知・送信 Lambda、SES イベント受信 Lambda、設定セット)を追加する。Web アプリに通知モジュールを追加し、認証ゲートの公開パスに配信停止の2パスを加える。

### Goals
- info-feed の取得結果だけを根拠に、NEWS の新着とその日の予定を検知し、同じ項目を二度検知しない。同じ新着を同じユーザーへ二度送らない
- 通知は、ON にした時点以降の新着だけを送り、運用開始、再有効化、ON への切り替えでさかのぼって大量送信しない
- 配信停止は、ログインなしで本人だけが行え、メールソフトのリンクの自動アクセスでは確定しない
- 送信の失敗、宛先の不達、SES の上限が、他のユーザーへの送信や画面表示に影響しない
- 確認と送信は毎朝7時(日本時間)の1日1回だけ。7時より後に追加された当日の予定は、その日は通知しない

### Non-Goals
- 公式サイトや SNS への取得アクセス、情報の絞り込み・保持(info-feed)
- ログイン、ユーザー登録、メールアドレスの確認(auth-cognito)
- メール以外の通知手段、通知の頻度や対象の個別設定、メールの開封・クリック計測
- 独自ドメインの導入(後回し。変更時の見直し点は Revalidation Triggers に記載)

## Boundary Commitments

### This Spec Owns
- 通知設定画面(`GET /notifications`)、設定の変更 API(`POST /notifications/settings`)、配信停止の確認画面(`GET /unsubscribe`)と確定 API(`POST /unsubscribe`)、画面用のクライアントスクリプト(`GET /notifications/client.js`)
- 通知の購読情報(ユーザー識別子、メールアドレスの控え、ON/OFF、ONにした時刻、配信可否)の保持
- 新着の検知記録(イベント)、配信記録、ベースライン、およびそれらを保持する通知用 DynamoDB テーブル(スキーマの権威)
- 検知と送信を行う定期ジョブ、メールの文面、送信失敗の再試行、SES のバウンス・苦情の反映
- 通知の有効・無効の切り替え(SSM)と、運営者向け文書(送信開始前の確認事項、切り替え手順、ログの見方)

### Out of Boundary
- 取得、絞り込み、取得結果の保持と削除、取得の有効・無効(info-feed)。通知側は取得結果を変更しない
- ログイン、セッション、ユーザー登録、メールアドレスの確認(auth-cognito)。通知側は確認済みのメールアドレスを `CurrentUser` として受け取るだけ
- SES の本番アクセス申請、送信元アドレス(ドメイン)の認証の実施(運営者の作業。手順は文書で示す)
- AI チャット(ai-chatbot)、X を含む SNS の監視・取得・保存

### Allowed Dependencies
- platform-foundation: `FeatureModule`、`ServiceDefinition` / `ServiceRegistry`、`secretProviderDefinition`、`renderTopPage`、`escapeHtml`、`resourceName` / `secretsPrefix` / `removalPolicy`、`FoundationStack` の実行ロールと CloudFront ドメイン
- auth-cognito: `getCurrentUser`(公開インターフェース経由のみ)。ゲートの公開パスの許可リストへの追加のみ
- info-feed: 公開インターフェース(`FeedReader`、`FeedItem`、`FeedSnapshot`、`SourceState`、`isOfficialDetailUrl`、`todayJst`)の読み取りのみ。feed テーブルへの書き込みはしない
- 依存方向は auth → feed → notification。notification から feed / auth への逆向きの依存を作らない(feed の内部ファイルを import しない)
- 外部: SES v2、SSM Parameter Store、DynamoDB、EventBridge

### Revalidation Triggers
- `FeedItem`(`url`、`firstSeenAt`、`source`、`title`、`date`、`category`)や `SourceState.lastSuccessAt`、`FeedSnapshot.mode` の意味の変更(検知とベースラインに影響)
- feed の保持期間(30日)の変更(通知側のイベント保持期間は、それより長い必要がある。現在90日)
- 通知テーブルのキー設計、`Subscriber` の形、配信停止トークンの形式と秘密の変更(過去のメールのリンクが無効になる)
- 認証ゲートの公開パスの変更(`/unsubscribe`、`/notifications/client.js`)
- 独自ドメインの導入(送信元アドレス、SES の識別子、配信停止リンクの URL、`SITE_BASE_URL`)
- SES の設定セット名、イベント送信先、リージョンの変更(バウンス反映に影響)

## Architecture

### Existing Architecture Analysis
- 機能は `FeatureModule` として `server.ts` の `modules` に追加する。認証ゲートが全ルートに先に適用され、公開パスは `auth/gate.ts` の許可リストのみ
- Hono はミドルウェアを登録順に適用するため、「ログイン後の最初のアクセスで設定を作る」ミドルウェアを持つ通知モジュールは、画面を返す feed モジュールより先(`[auth, notification, feed]`)に登録する
- Web Lambda は CloudFront の OAC 経由で関数 URL(AWS_IAM)に接続されており、POST には本文の SHA-256(`x-amz-content-sha256`)が要る。既存の認証画面は JavaScript の fetch でこれを付けている。通知の POST も同じ方式にする
- CDK は機能単位のスタックで、後続スタックが基盤の出力を一方向に参照する。Web の実行ロールへの権限は、`FeedStack` と同様に、後続スタック側から `fromRoleArn` で付与する
- feed の読み取りは `FeedReader`(`readSnapshot(now)`)で、feed テーブルを DynamoDB から読む。通知の定期ジョブも同じ読み取りを使う

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Browser[Browser] --> CF[CloudFront]
    CF --> WebLambda[Web Lambda container]
    Mail[Mail client] -->|unsubscribe link| CF
    subgraph FoundationStack
        WebLambda
    end
    subgraph FeedStack
        FeedTable[(Feed table)]
    end
    subgraph NotificationStack
        Rule[EventBridge rate rule] --> Detector[Detector Lambda]
        Table[(DynamoDB notification table TTL)]
        BounceRule[EventBridge SES rule] --> Blocker[Delivery events Lambda]
        ConfigSet[SES configuration set]
    end
    WebLambda -->|subscriber read write| Table
    Detector -->|read write| Table
    Detector -->|read only| FeedTable
    Detector -->|SendEmail| SES[Amazon SES]
    SES --> ConfigSet
    ConfigSet -->|bounce complaint events| BounceRule
    Blocker -->|mark blocked| Table
    Detector -->|GetParameter| SSM[SSM Parameter Store]
    WebLambda -->|GetParameter secret| SSM
    WebLambda -->|read only| FeedTable
```

**Architecture Integration**:
- Selected pattern: 定期ジョブ(検知と送信)と Web(設定と配信停止)を、通知テーブルを介して分離する。検知は feed テーブルの読み取りのみ。送信状態は通知テーブルの条件付き書き込みで管理する
- Domain/feature boundaries: `app/src/notification/` に、購読情報、画面、検知・送信、イベント反映を置く。Web ルートは購読情報のストアだけに依存し、検知・送信のコード(SES)を import しない。定期ジョブは `FeedReader` と通知ストアを使う
- Existing patterns preserved: `FeatureModule`、`ServiceDefinition`(local はメモリ実装)、feature-first のディレクトリ、`.js` 拡張子付き相対 import、CDK のスタック分割と一方向参照、`NodejsFunction`、SSM による運営者設定(実行ごとに読む)
- New components rationale: 定期ジョブ(リクエスト外で実行するため)、SES イベント受信(バウンスと苦情を反映するため)、`NotificationStack`(テーブルと送信のライフサイクルを基盤から分けるため)
- Steering compliance: 通知設定は DynamoDB、メールは SES、定期実行は EventBridge + Lambda(tech.md)。外部サービス(SES)は薄いアダプタ(`Mailer`)で包み、テストで差し替える。IAM は最小権限(Web は購読情報の読み書きのみ、送信は定期ジョブのみ)

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | Hono のサーバー描画 HTML + 小さなクライアントスクリプト(fetch + SHA-256) | 通知設定画面、配信停止画面 | スクリプトは外部ファイル(CSP の script-src 'self' のため)。`/notifications/client.js` |
| Backend / Services | TypeScript 6.0 系、Node.js 24、`@aws-sdk/client-sesv2` 3.1174.0(既存の AWS SDK と同じ版に固定。導入時に公開から7日以上であることを確認) | 検知、送信、イベント反映 | SES は `Mailer` アダプタに閉じ込める |
| Data / Storage | DynamoDB(オンデマンド、TTL 属性 `expiresAt`、スパース GSI `pending-index`)、`@aws-sdk/lib-dynamodb` 3.1174.0 | 購読情報、検知記録、配信記録 | 既存の feed のクライアント生成と同じ方式 |
| Messaging / Events | EventBridge ルール `cron(0 22 * * ? *)`(UTC の22時 = 日本時間の毎朝7時)、SES 設定セットのイベント送信先(EventBridge の既定バス) | 検知と送信の起動、バウンス・苦情の受信 | 実行時刻は固定(コンテキストでは変えない)。起動の失敗は Lambda の非同期再試行(2回)で補う |
| Infrastructure / Runtime | CDK `NotificationStack`、`NodejsFunction`(Node.js 24)、SES 設定セット、SSM Parameter Store | 定期ジョブ、イベント受信、運営者設定 | 既存の `stage.ts` の命名規則に従う |

## File Structure Plan

### Directory Structure
```
app/src/notification/
├── types.ts                  # Subscriber, DeliverabilityState, NotificationEvent, EventState, Delivery, DeliveryStatus(契約の型)
├── policy.ts                 # 定数: イベント保持日数(90)、配信記録保持日数(90)、古さの上限(48時間)、1回の実行内の再試行(3回、待ち時間は5秒と30秒)と NEWS の翌日以降の再試行を含む総試行の上限(6)、リース時間(10分)、1回の実行の送信上限(200)、送信間隔の既定
├── index.ts                  # 公開インターフェース: createNotification(module を持つ Notification)
├── store.ts                  # SubscriberStore / NotificationStore インターフェースと notificationStoreDefinition(ServiceDefinition)
├── dynamo-store.ts           # DynamoDB 実装(キー設計、条件付き書き込み、GSI、TTL)
├── memory-store.ts           # ローカル用のメモリ実装
├── subscribers.ts            # 購読情報のサービス: ensureSubscriber(初回登録)、setEnabled、applyBlock、メールアドレスの同期
├── unsubscribe-token.ts      # トークンの署名と検証(純粋関数 + 秘密の取得)
├── routes.ts                 # FeatureModule: 初回登録ミドルウェア、/notifications、/notifications/settings、/notifications/client.js、/unsubscribe
├── client-script.ts          # ブラウザ用: ON/OFF 切り替えと配信停止の fetch(SHA-256 ヘッダー付き)
├── views/settings-page.ts    # 通知設定画面(状態、切り替え、ようこその案内、保存失敗の表示)
├── views/unsubscribe-page.ts # 配信停止の確認画面、完了画面、無効なリンクの画面
├── detector/
│   ├── eligibility.ts        # 送信対象ユーザーの判定(純粋関数)
│   ├── mail.ts               # 件名と本文の組み立て(純粋関数)
│   ├── mailer.ts             # Mailer インターフェースと SES v2 実装、エラーの分類
│   ├── detect.ts             # ベースラインと新着検知(依存を注入)
│   ├── deliver.ts            # 1件の新着を対象ユーザーへ送る(配信記録の確保、再試行、失敗の記録)
│   ├── run-notification.ts   # 実行の手順(gate、検知、期限切れ処理、配信、スロットル、時間切れ)
│   ├── flags.ts              # SSM から有効・無効、連絡先、署名の秘密を読む(キャッシュなし)
│   └── handler.ts            # Lambda エントリーポイント(AWS の依存を組み立てて run-notification を呼ぶ)
└── events/
    └── handler.ts            # SES のバウンス・苦情イベントを受け、該当ユーザーの配信可否を blocked にする
app/test/notification/        # src と同じ構成
infra/lib/notification-stack.ts       # テーブル、GSI、2つの Lambda、ルール、SES 設定セット、権限の付与
infra/test/notification-stack.test.ts # テンプレートの検証
docs/notification/operations.md       # 運営者向け: 送信開始前の確認事項、切り替え手順、SSM、ログの見方
```

### Modified Files
- `app/src/server.ts` — 通知モジュールを作り、`modules` に `[auth.module, notification.module, feed.module]` の順で追加する
- `app/src/auth/gate.ts` — `PUBLIC_PATHS` に `/unsubscribe` と `/notifications/client.js` を追加する(`isPublicPath` の挙動は変えない)
- `app/src/feed/index.ts` — 公開インターフェースとして `createFeedReader(region, tableName)`(`FeedReader` を返す)、`isOfficialDetailUrl`、日本時間の今日を返す `todayJst`、`FeedSnapshot` / `SourceState` の型を再エクスポートする(既存の挙動は変えない)
- `app/src/views/top-page.ts` — アカウントバーに「通知設定」のリンクを追加する
- `app/src/config/schema.ts` / `load-config.ts` — `AwsSettings` に `notificationTableName` を追加し、`CONNECTION_MODE=aws` では `NOTIFICATION_TABLE_NAME` を必須にする
- `app/package.json` — `@aws-sdk/client-sesv2` を追加する
- `infra/lib/foundation-stack.ts` — Lambda の環境変数 `NOTIFICATION_TABLE_NAME`(`resourceName(stage, 'notification')`)を追加する
- `infra/lib/stage.ts` / `infra/bin/infra.ts` — `notificationStackName` と `NotificationStack` の追加(`sesFromEmail` / `sesRegion` の再利用と、送信用リージョンがスタックのリージョンと異なる場合の検証を含む)
- `docs/architecture/overview.md` — 通知スタックを構成図に反映する
- `app/test/config/load-config.test.ts`、`app/test/auth/gate*.test.ts`、`app/test/services/registry.test.ts`、`app/test/auth/provider.test.ts`、`infra/test/foundation-stack.test.ts` — 上記の変更に追従する

## System Flows

### 検知と送信の1回の実行(毎朝7時)

```mermaid
sequenceDiagram
    participant EB as EventBridge
    participant D as Detector
    participant S as SSM
    participant F as Feed table
    participant T as Notification table
    participant M as SES
    EB->>D: 起動
    D->>S: notification/enabled と contact を取得
    alt 無効、または contact なし
        D-->>EB: 終了(feed も SES も読まない)
    else 有効
        D->>F: FeedReader.readSnapshot
        alt mode が enabled でない
            D-->>EB: 終了(新着を検知しない)
        else mode が enabled
            alt news の取得成功の実績なし
                D-->>D: NEWS は飛ばす
            else NEWS のベースライン未作成
                D->>T: 既存の NEWS を baselined で記録し、ベースラインを作成
            else
                D->>T: 未記録の NEWS を pending で条件付き書き込み
            end
            alt schedule の取得成功の実績なし
                D-->>D: SCHEDULE は飛ばす
            else
                D->>T: 日付が今日(日本時間)の予定を、その日付で未記録なら pending で条件付き書き込み
            end
            D->>T: 古い pending を expired にする
            D->>T: pending のイベントと購読者を取得
            loop イベントごと、対象ユーザーごと
                D->>T: 配信記録を条件付きで確保
                D->>M: SendEmail 間隔を空けて
                D->>T: sent または retry か failed を記録
            end
            D->>T: 全対象が終わったイベントを done にする
        end
    end
```

- 情報源ごとに独立して、取得成功の実績の有無を見る。ベースラインを持つのは NEWS だけ。SCHEDULE は「今日の予定」を選ぶので、運用開始日の予定も通常どおり対象になる
- 同じ日に再実行されても、検知記録と配信記録の条件付き書き込みで二重送信しない(同時実行数の制限には頼らない)
- 1回の実行は、送信の上限(200通)または残り時間が少なくなった時点で終了する。残りの NEWS は翌朝の実行で続ける。SCHEDULE は当日限りのため、翌日には送らない(`expired` として記録する)
- 起動自体が失敗した場合は、Lambda の非同期再試行で数分以内にやり直す
- SES の送信上限(`Throttling`、`LimitExceeded`、`SendingPaused` 相当)を検知したら、その実行の送信をやめる(他は何も壊さない)

### 配信の状態

```mermaid
stateDiagram-v2
    [*] --> Sending: 条件付きで確保
    Sending --> Sent: 送信成功
    Sending --> Retry: 一時的な失敗(実行内の再試行も尽きた)
    Sending --> Failed: 恒久的な失敗
    Retry --> Sending: 次回以降に再確保
    Retry --> GaveUp: 上限回数を超えた
    Sending --> Sending: リース切れ後に再確保
```

- `Sending` はリース(10分)付き。リース内の `Sending` は確保できない(他の実行が処理中)。リース切れの `Sending` は中断とみなして再確保できる(要件 3.3)
- `Sent`、`Failed`(宛先が拒否されたなど)、`GaveUp` は終端。終端のユーザーには以降送らない
- 実行内では、一時的な失敗を最大3回(待ち時間5秒、30秒)まで再試行する。それでも失敗した NEWS は `Retry` にして、翌朝の実行で再確保する(総試行が6回に達する、または NEWS の古さの上限を超えたら `GaveUp`)。SCHEDULE は当日限りなので、実行内の再試行が尽きたら `GaveUp`
- イベントは、対象ユーザーすべてが終端になった時点で `done` になる(`pending-index` から外れる)

### 配信停止

```mermaid
sequenceDiagram
    participant U as User
    participant W as Web
    participant T as Notification table
    U->>W: GET /unsubscribe token
    W->>W: トークンを検証 状態は変えない
    W-->>U: 確認画面
    U->>W: POST /unsubscribe JSON token と SHA-256 ヘッダー
    W->>T: 購読を OFF にする
    W-->>U: 停止した旨
```

- GET は状態を変えない(リンクの自動アクセスでは確定しない)。確定は JavaScript の POST のみ
- トークンが不正または検証に失敗した場合は、設定を変えず、「ログインして通知設定から OFF にできる」旨の画面を返す

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | 毎朝7時(日本時間)に1回だけ確認して送信 | NotificationStack(Rule)、Detector handler、runNotification | `cron(0 22 * * ? *)` | 検知と送信の1回の実行 |
| 1.2 | 未通知の NEWS を新着として検知 | detect | `detectNewEvents` | 検知と送信の1回の実行 |
| 1.3 | 当日の予定を、その日付で未通知なら検知 | detect(`todayJst` と予定の日付が一致) | `detectNewEvents` | 検知と送信の1回の実行 |
| 1.4 | 外部サイトにアクセスせず取得結果だけで検知 | detect(`FeedReader` のみ)、IAM(feed テーブルは読み取りのみ) | `FeedReader.readSnapshot` | 検知と送信の1回の実行 |
| 1.5 | NEWS の同じ項目、予定の同じ日付を二度検知しない | NotificationStore(`EVENT#` の条件付き書き込み。予定のキーは URL と日付、保持90日) | `putEventIfAbsent` | 検知と送信の1回の実行 |
| 1.6 | 運用開始時の既存 NEWS を通知しない(当日の予定は対象) | detect(NEWS のベースライン) | `baselineSource` | 検知と送信の1回の実行 |
| 1.7 | 対象外の項目は通知しない | detect(`FeedReader` が絞り込み済みの項目だけを返す契約) | `FeedSnapshot.items` | — |
| 1.8 | 予定の日付変更は変更後の当日だけ通知、日付以外の変更は再通知しない | NotificationStore(予定のキーは URL と日付) | `eventIdFor(source, url, date)` | — |
| 2.1 | 通知 ON の全ユーザーへ送る | runNotification、deliver、eligibility | `selectRecipients` | 検知と送信の1回の実行 |
| 2.2 | 新着1件につき1通 | deliver(イベント × ユーザーごとに1回送信) | `Mailer.send` | 配信の状態 |
| 2.3 | OFF のユーザーへ送らない | eligibility | `selectRecipients` | — |
| 2.4 | 本文に項目の4要素と区別 | mail | `composeMail` | — |
| 2.5 | 公式の本文や画像を含めない | mail(`NotificationEvent` の4要素のみ) | `NotificationEvent` | — |
| 2.6 | 非公式と出典の記載 | mail | `composeMail` | — |
| 2.7 | 本人のメールアドレスだけに送る | deliver、Mailer(宛先は1件のみ、CC / BCC なし) | `Mailer.send` | — |
| 2.8 | 送信の間隔を調整 | runNotification(送信間隔の待機、1回の実行の送信上限) | `SEND_INTERVAL_MS` | 検知と送信の1回の実行 |
| 3.1 | 同じ新着を同じユーザーへ二度送らない | deliver(配信記録の条件付き確保) | `claimDelivery` | 配信の状態 |
| 3.2 | 処理が重複しても二度送らない | `claimDelivery`(配信記録の条件付き確保) | `claimDelivery` | 配信の状態 |
| 3.3 | 中断後は未送信のユーザーだけ続きを送る | deliver(リース切れの再確保、`Sent` は再確保しない) | `claimDelivery` | 配信の状態 |
| 3.4 | OFF の間の新着をさかのぼらない | eligibility(`enabledSince`)、subscribers(ON にした時刻の更新) | `selectRecipients`、`setEnabled` | — |
| 3.5 | 登録前の新着を送らない | eligibility(`enabledSince`)、subscribers(登録時刻) | `selectRecipients`、`ensureSubscriber` | — |
| 4.1 | 初回ログインで ON で登録 | subscribers、routes(初回登録ミドルウェア) | `ensureSubscriber` | — |
| 4.2 | 登録した旨と OFF の方法を案内 | routes(初回登録時に `/notifications?welcome=1` へ1回転送)、settings-page | `GET /notifications` | — |
| 4.3 | 状態と切り替え操作を表示 | settings-page、client-script | `GET /notifications` | — |
| 4.4 | OFF で以降送らない | subscribers、eligibility | `setEnabled`、`selectRecipients` | — |
| 4.5 | ON で以降の新着から送る | subscribers(`enabledSince` を更新)、eligibility | `setEnabled`、`selectRecipients` | — |
| 4.6 | 切り替え後の状態を表示 | settings-page、client-script | `POST /notifications/settings` | — |
| 4.7 | 保存失敗時は表示して変更前を保つ | routes(失敗時は 500 とエラーの本文)、client-script(表示を戻す)、`setEnabled`(条件付き更新) | `POST /notifications/settings` | — |
| 4.8 | 未ログインでは表示せずログインを求める | 既存の認証ゲート(`/notifications` は許可リスト外) | `createAuthGate` | — |
| 4.9 | 自分の設定だけを閲覧・変更 | routes(`getCurrentUser(c).id` のみを使い、リクエストにユーザー識別子を受け取らない) | `GET /notifications`、`POST /notifications/settings` | — |
| 4.10 | スマートフォンで読める | settings-page、unsubscribe-page(viewport と単一カラムの CSS) | — | — |
| 5.1 | すべてのメールに配信停止リンク | mail、unsubscribe-token | `composeMail`、`signUnsubscribeToken` | — |
| 5.2 | リンクでログインなしに確認画面へ | routes(`GET /unsubscribe`)、auth gate の公開パス | `GET /unsubscribe` | 配信停止 |
| 5.3 | 確定で OFF にして停止した旨を表示 | routes(`POST /unsubscribe`)、subscribers、unsubscribe-page | `POST /unsubscribe` | 配信停止 |
| 5.4 | 以降の新着を送らない | subscribers、eligibility | `setEnabled`、`selectRecipients` | — |
| 5.5 | 本人のみに紐づけ | unsubscribe-token(HMAC 署名) | `verifyUnsubscribeToken` | — |
| 5.6 | 不正なリンクは変更せず案内 | routes、unsubscribe-page(無効なリンクの画面) | `GET /unsubscribe`、`POST /unsubscribe` | 配信停止 |
| 5.7 | ログインなしで確認から確定まで操作 | auth gate の公開パス、client-script(`/notifications/client.js`) | `POST /unsubscribe` | 配信停止 |
| 5.8 | 停止後に ON にすれば再び送る | subscribers(`enabledSince` を更新) | `setEnabled` | — |
| 5.9 | リンクの自動アクセスだけでは確定しない | routes(GET は状態を変えない)、JavaScript の POST のみ確定 | `GET /unsubscribe` | 配信停止 |
| 6.1 | 失敗を記録し他のユーザーへ続ける | deliver、runNotification | `notification.delivery.*` ログ | 配信の状態 |
| 6.2 | 一時的な失敗は間隔を空けて再送 | deliver(`Retry` と次回試行時刻) | `nextAttemptAt` | 配信の状態 |
| 6.3 | 上限を超えたら諦めて記録 | deliver(`GaveUp`、ログ `notification.delivery.gave_up`) | `DeliveryStatus` | 配信の状態 |
| 6.4 | 宛先不達を検知したら以降を止める | events handler、subscribers(`applyBlock`)、eligibility(`deliverability`) | `applyBlock` | — |
| 6.5 | 取得結果を読めなければ通知済みにしない | detect(読み取り失敗時は何も書かず終了) | `FeedReader.readSnapshot` | 検知と送信の1回の実行 |
| 6.6 | 失敗が画面表示に影響しない | Web と定期ジョブの分離、routes(初回登録の失敗は表示を妨げない) | — | — |
| 6.7 | NEWS は48時間超、予定は当日を過ぎたら送らず記録 | runNotification(NEWS は `firstSeenAt` から48時間超、予定は `date` が今日より前を `expired`) | `STALE_AFTER_MS`、ログ `notification.event.expired` | 検知と送信の1回の実行 |
| 7.1 | 運営者が有効・無効を切り替え | flags(SSM `notification/enabled`) | `readEnabled` | 検知と送信の1回の実行 |
| 7.2 | 無効時は送らず確認もしない | runNotification(最初に gate を判定) | `readEnabled` | 検知と送信の1回の実行 |
| 7.3 | feed の自動取得が無効なら検知しない | detect(`FeedSnapshot.mode` が `enabled` のときだけ) | `FeedSnapshot.mode` | 検知と送信の1回の実行 |
| 7.4 | 許可確認済みの情報源の項目だけ | detect(feed の項目だけを入力にする) | `FeedReader` | — |
| 7.5 | SNS を監視・取得・保存しない | 取得コードを持たない設計、IAM(外部アクセスなし) | — | — |
| 7.6 | 送信者の表示と配信停止の方法を記載 | mail、flags(`notification/contact`) | `composeMail` | — |
| 7.7 | 送信元は運営者管理のアドレス | NotificationStack(`SES_FROM_EMAIL`、IAM の `ses:FromAddress` 条件)、Mailer | `Mailer.send` | — |
| 7.8 | 宛先は登録したメールアドレスのみ | subscribers(`CurrentUser.email` のみを保存)、deliver | `ensureSubscriber` | — |
| 7.9 | 私的情報や誤解を招く表現を追加しない | mail(固定の文言と項目の4要素のみ) | `composeMail` | — |
| 7.10 | 送信の実績をメールアドレスを残さず記録 | deliver(ログはユーザー識別子とイベント識別子のみ)、配信記録 | `notification.delivery.*` ログ | — |
| 7.11 | 送信開始前の確認事項を文書化 | `docs/notification/operations.md` | — | — |
| 7.12 | 他の目的に使わない | 設計上、購読情報の読み出しを通知モジュールに限定(公開インターフェースにメールアドレスの一覧取得を出さない) | `SubscriberStore`(内部) | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| NotificationStore / SubscriberStore | Data | 購読情報、イベント、配信記録の保持 | 1.5, 1.8, 3.1–3.3, 7.10 | DynamoDB (P0) | Service, State |
| Subscribers | Web / Domain | 初回登録、ON/OFF、配信可否の更新 | 3.4, 3.5, 4.1, 4.4, 4.5, 5.4, 5.8, 6.4, 7.8 | SubscriberStore (P0) | Service |
| UnsubscribeToken | Web / Domain | 配信停止トークンの署名と検証 | 5.1, 5.5 | SecretProvider (P0) | Service |
| Notification routes / views / client script | Web | 通知設定と配信停止の画面と API | 4.1–4.10, 5.2, 5.3, 5.6, 5.7, 5.9, 6.6 | Subscribers (P0)、UnsubscribeToken (P0)、`getCurrentUser` (P0) | API |
| detect | Job | ベースラインと新着の検知 | 1.2–1.8, 6.5, 7.3, 7.4 | FeedReader (P0)、NotificationStore (P0) | Service |
| eligibility / mail | Job | 送信対象の判定と文面 | 2.1–2.7, 3.4, 3.5, 5.1, 6.4, 7.6, 7.9 | なし | Service |
| Mailer | Job | SES への送信とエラー分類 | 2.7, 6.2, 7.7 | SES (P0) | Service |
| deliver / runNotification / flags / handler | Job | 配信の確保・再試行、実行の手順、運営者設定 | 1.1, 2.1, 2.2, 2.8, 3.1–3.3, 6.1–6.3, 6.7, 7.1, 7.2, 7.10 | Mailer (P0)、NotificationStore (P0)、flags (P0) | Batch |
| Delivery events handler | Job | バウンス・苦情の反映 | 6.4 | NotificationStore (P0) | Event |
| NotificationStack | Infra | テーブル、定期ジョブ、SES 設定セット、権限 | 1.1, 1.4, 3.2, 6.4, 7.5, 7.7 | FeedStack のテーブル (P0)、FoundationStack の実行ロール (P0) | — |

### Data

#### NotificationStore / SubscriberStore

| Field | Detail |
|-------|--------|
| Intent | 購読情報、新着の検知記録、配信記録を保持し、重複を防ぐ条件付き操作を提供する |
| Requirements | 1.5, 1.8, 3.1, 3.2, 3.3, 7.10 |

**Responsibilities & Constraints**
- Web は購読情報(`SUBSCRIBER`)の読み書きだけを使い、IAM も `GetItem` / `PutItem` / `UpdateItem` に限り、さらに `dynamodb:LeadingKeys` の条件でパーティションキーを `SUBSCRIBER` に限る(検知記録・配信記録は読み書きできない。Scan・Delete も不要)
- 定期ジョブは全項目を扱う。購読者の一覧は pk の Query 1回(利用者数は少数)
- 検知記録は feed の保持期間(30日)より長い90日保持する。TTL 属性は `expiresAt`(epoch 秒)

**Contracts**: Service [x] / State [x]

##### Service Interface
```typescript
export type DeliverabilityState = 'ok' | 'blocked';
export type EventState = 'baselined' | 'pending' | 'done' | 'expired';
export type DeliveryStatus = 'sending' | 'sent' | 'retry' | 'failed' | 'gave_up';

export interface Subscriber {
  readonly userId: string;
  readonly email: string;
  readonly enabled: boolean;
  readonly enabledSince: string;          // ISO 8601。ON にした時刻(登録時と、OFF から ON に切り替えた時刻)
  readonly deliverability: DeliverabilityState;
  readonly updatedAt: string;
}

export interface NotificationEvent {
  readonly eventId: string;               // NEWS は sha256(url)、SCHEDULE は sha256(url + "#" + date) の16進
  readonly url: string;
  readonly title: string;
  readonly date: string;                  // YYYY-MM-DD
  readonly category: string;
  readonly source: 'news' | 'schedule';
  readonly firstSeenAt: string;           // feed の firstSeenAt(古さの判定用)
  readonly detectedAt: string;
  readonly state: EventState;
}

export interface Delivery {
  readonly eventId: string;
  readonly userId: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly nextAttemptAt: string | undefined;
  readonly leaseUntil: string | undefined;
}

export interface SubscriberStore {
  get(userId: string): Promise<Subscriber | undefined>;
  /** 存在しないときだけ作る。作ったら true、既にあれば false。 */
  createIfAbsent(subscriber: Subscriber): Promise<boolean>;
  /** ON/OFF を更新する。ON への切り替えでは enabledSince を now にする。存在しなければ undefined。 */
  setEnabled(userId: string, enabled: boolean, now: Date): Promise<Subscriber | undefined>;
  /** メールアドレスが変わったときに更新し、deliverability を ok に戻す。 */
  syncEmail(userId: string, email: string, now: Date): Promise<void>;
  setDeliverability(userId: string, state: DeliverabilityState, now: Date): Promise<void>;
  list(): Promise<readonly Subscriber[]>;      // 定期ジョブ専用
}

export interface NotificationStore extends SubscriberStore {
  /** 未記録のときだけ作る。作ったら true。 */
  putEventIfAbsent(event: NotificationEvent): Promise<boolean>;
  isBaselined(source: 'news' | 'schedule'): Promise<boolean>;
  putBaseline(source: 'news' | 'schedule', at: Date): Promise<void>;
  listPending(): Promise<readonly NotificationEvent[]>;      // スパース GSI
  setEventState(eventId: string, state: 'done' | 'expired', now: Date): Promise<void>;
  listDeliveries(eventId: string): Promise<readonly Delivery[]>;
  /** 確保できたら true。存在しない、またはリース切れの sending、または retry のときだけ確保できる。 */
  claimDelivery(eventId: string, userId: string, now: Date, lease: Date): Promise<boolean>;
  finishDelivery(
    eventId: string,
    userId: string,
    result: { status: Exclude<DeliveryStatus, 'sending'>; attempts: number; nextAttemptAt?: Date },
  ): Promise<void>;
}
```
- Preconditions: `setEnabled` と `syncEmail` は、ログインしたユーザー自身の `userId` だけで呼ぶ(Web)
- Postconditions: `putEventIfAbsent` は同じ `eventId` に対して最大1回だけ true。`claimDelivery` は、同じ `(eventId, userId)` に対して、同時に1つの呼び出しだけが true を得る
- Invariants: メールアドレスはイベントや配信記録に保存しない(購読情報にだけ置く)。`Sent`、`Failed`、`GaveUp` は `claimDelivery` で確保できない

##### State Management(物理キー)
| 種別 | `pk` | `sk` | 属性 |
|------|------|------|------|
| 購読情報 | `SUBSCRIBER` | `USER#{userId}` | `email`、`enabled`、`enabledSince`、`deliverability`、`updatedAt` |
| 検知記録 | `EVENT#{eventId}` | `META` | `url`、`title`、`date`、`category`、`source`、`firstSeenAt`、`detectedAt`、`state`、`pendingKey`(`pending` のときだけ `PENDING`)、`expiresAt` |
| 配信記録 | `EVENT#{eventId}` | `DELIVERY#{userId}` | `status`、`attempts`、`nextAttemptAt`、`leaseUntil`、`expiresAt` |
| ベースライン | `BASELINE` | `SOURCE#news` / `SOURCE#schedule` | `at` |

- GSI `pending-index`: パーティションキー `pendingKey`、ソートキー `detectedAt`(スパース。`pending` のイベントだけ)
- 購読情報とベースラインには `expiresAt` を付けない。検知記録と配信記録は90日で消える
- ローカルは `memory-store.ts`(`connectionMode=local`)。画面の確認用に購読情報を保持する(送信はしない)

### Web

#### Subscribers

| Field | Detail |
|-------|--------|
| Intent | 初回登録、ON/OFF、メールアドレスの同期、配信可否の更新を提供する |
| Requirements | 3.4, 3.5, 4.1, 4.4, 4.5, 5.4, 5.8, 6.4, 7.8 |

##### Service Interface
```typescript
export interface SubscribersService {
  /** 登録がなければ ON で作り created=true を返す。あればメールアドレスを同期する。 */
  ensureSubscriber(user: CurrentUser, now: Date): Promise<{ subscriber: Subscriber; created: boolean }>;
  get(userId: string): Promise<Subscriber | undefined>;
  setEnabled(userId: string, enabled: boolean, now: Date): Promise<Subscriber | undefined>;
  applyBlock(userId: string, now: Date): Promise<void>;
}
```
- `enabledSince` は、登録時と、OFF から ON に切り替えた時に `now` にする。ON のままの再設定では更新しない(通知の対象範囲を広げない)
- インスタンス内に、確認済みのユーザー識別子を短時間(5分)キャッシュし、毎回の DynamoDB の読み取りを避ける。メールアドレスが変わったかは、キャッシュに入れたメールアドレスと比べて判断する
- エラーは投げる。呼び出し側(ミドルウェア)が、画面表示を妨げない形で扱う

#### UnsubscribeToken

##### Service Interface
```typescript
export interface UnsubscribeTokens {
  sign(userId: string): Promise<string>;
  verify(token: string): Promise<{ readonly userId: string } | undefined>;   // 不正は undefined。例外にしない
}
```
- 形式: `base64url(userId).base64url(HMAC-SHA256(secret, "unsubscribe:" + userId))`。比較は `timingSafeEqual`。秘密は `notification/unsubscribe-secret`(SSM SecureString)。秘密が読めないときは、署名は例外、検証は `undefined`(安全側。通知設定からの OFF に誘導する)

#### Notification routes / views / client script

| Field | Detail |
|-------|--------|
| Intent | 通知設定と配信停止の画面と API |
| Requirements | 4.1–4.10, 5.2, 5.3, 5.6, 5.7, 5.9, 6.6 |

##### API Contract
| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | `/notifications` | クエリ `welcome=1`(任意) | 通知設定画面(状態、切り替え、ようこその案内) | 未ログインは認証ゲートがログインへ転送 |
| POST | `/notifications/settings` | JSON `{ "enabled": boolean }`。`content-type: application/json` と `x-amz-content-sha256` が必須 | 200 `{ "ok": true, "enabled": boolean }` | 400(形式不正)、403(ヘッダー不足)、500(保存失敗。設定は変わらない) |
| GET | `/notifications/client.js` | なし | クライアントスクリプト | — |
| GET | `/unsubscribe` | クエリ `token` | トークンが有効なら確認画面、不正なら無効なリンクの画面(いずれも状態を変えない) | — |
| POST | `/unsubscribe` | JSON `{ "token": string }`。`content-type: application/json` と `x-amz-content-sha256` が必須 | 200 `{ "ok": true }` | 400(トークン不正。設定は変わらない)、500(保存失敗) |

- ミドルウェア: ログイン済みで、`/unsubscribe`、`/auth/`、`/healthz`、`/notifications/client.js` 以外の `GET`(`accept` に `text/html`)のとき、`ensureSubscriber` を呼ぶ。`created` のときだけ `302 /notifications?welcome=1` に転送する(1回だけ)。失敗は警告ログに残し、画面の表示は続ける(要件 6.6)
- 設定の変更 API は、リクエストにユーザー識別子を受け取らず、`getCurrentUser(c).id` だけを使う(要件 4.9)。`POST` は JSON と `x-amz-content-sha256` を必須とし、クロスサイトのフォーム送信を拒否する
- 画面は `Cache-Control: no-store` と `Referrer-Policy: no-referrer`(`secureHeaders` の既定)で返し、`/unsubscribe` の画面には `noindex` を付ける。トークンを含む URL は記録しない(リクエストログのクエリを出さない設定を確認する)
- クライアントスクリプト: JavaScript が無効な環境では、画面に「JavaScript を有効にしてください」と、ログインして設定する方法を表示する。送信ボタンは、送信中は無効にし、失敗時は表示を元の状態に戻してエラーを示す

### Job

#### detect

##### Service Interface
```typescript
export interface DetectResult {
  readonly baselined: readonly 'news'[];
  readonly newEvents: readonly NotificationEvent[];
}

export function detectNewEvents(
  snapshot: FeedSnapshot,
  store: Pick<NotificationStore, 'putEventIfAbsent' | 'isBaselined' | 'putBaseline'>,
  now: Date,
): Promise<DetectResult>;
```
- 手順: `snapshot.mode !== 'enabled'` なら何もしない。情報源ごとに、`SourceState.lastSuccessAt` がなければ飛ばす
  - NEWS: ベースライン未作成なら、既存の項目をすべて `baselined` で記録してから `putBaseline`。作成済みなら、項目ごとに `pending` で `putEventIfAbsent`(キー `sha256(url)`)し、true のものを新着とする。`firstSeenAt` から48時間を超えている項目は、`expired` で記録して送らない
  - SCHEDULE: `date` が `todayJst(now)` の項目だけを選び、`pending` で `putEventIfAbsent`(キー `sha256(url + "#" + date)`)し、true のものを当日の通知の対象とする。ベースラインは持たない
- 項目の `url` は `isOfficialDetailUrl` で検証し、通らない項目は検知しない(メールにリンクを入れるため)
- `readSnapshot` が失敗したら例外を投げ、何も記録しない(次回の実行で再び検知できる。要件 6.5)

#### eligibility / mail

##### Service Interface
```typescript
export function selectRecipients(
  event: NotificationEvent,
  subscribers: readonly Subscriber[],
): readonly Subscriber[];

export interface ComposedMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly unsubscribeUrl: string;
}

export function composeMail(input: {
  readonly event: NotificationEvent;
  readonly siteBaseUrl: string;
  readonly unsubscribeToken: string;
  readonly operatorContact: string;
}): ComposedMail;
```
- `selectRecipients`: `enabled` かつ `deliverability === 'ok'` かつ `enabledSince <= event.detectedAt` のユーザーだけを返す
- `composeMail`: 件名は `【新着】`(NEWS)または `【今日の予定】`(SCHEDULE)の後にタイトル(改行は取り除く)。本文はタイトル、日付、カテゴリ、公式サイト上の元ページのリンク、種別(NEWS または SCHEDULE)、非公式のファンサイトである旨と出典(公式サイト)、通知設定画面のリンク、配信停止リンク(`{siteBaseUrl}/unsubscribe?token=...`)、送信者(運営者)の表示と連絡先。公式サイトの本文や画像は含めない。HTML はすべてエスケープする
- ヘッダー: `List-Unsubscribe: <配信停止の URL>` を付ける。`List-Unsubscribe-Post` は付けない(関数 URL の OAC では、メールクライアントのワンクリック POST が本文の SHA-256 ヘッダーを持てず、拒否されるため)

#### Mailer

##### Service Interface
```typescript
export type MailErrorKind = 'transient' | 'permanent' | 'throttled' | 'account';

export type MailResult =
  | { readonly ok: true; readonly messageId: string }
  | { readonly ok: false; readonly kind: MailErrorKind };

export interface Mailer {
  send(input: { to: string; userId: string; mail: ComposedMail }): Promise<MailResult>;
}
```
- SES v2 `SendEmail`(Simple)で送る。宛先は `to` の1件のみ。`ConfigurationSetName` と `EmailTags`(`userId`)を付ける。`FromEmailAddress` は設定値
- 分類: `MessageRejected`、`BadRequestException`(宛先の拒否、未確認のアドレスなど)は `permanent`。`TooManyRequestsException`、`LimitExceededException` は `throttled`。`AccountSuspendedException`、`SendingPausedException` は `account`。その他(ネットワーク、5xx)は `transient`

#### deliver / runNotification

##### Batch / Job Contract
- Trigger: EventBridge `cron(0 22 * * ? *)`(日本時間の毎朝7時、1日1回)。同じ日に再実行されても、記録の条件付き書き込みで二重送信しない
- 入力: なし(SSM の運営者設定、feed テーブル、通知テーブルから読む)
- 手順: 上の「検知と送信の1回の実行」のとおり。`deliver` は、1件のイベントと1人のユーザーについて、`claimDelivery` → `Mailer.send` → `finishDelivery` を行う
  - `sent`: `finishDelivery(sent)`
  - `transient`: 実行内で最大3回(待ち時間5秒、30秒)まで再試行する。尽きたら、SCHEDULE は `gave_up`(ログ `notification.delivery.gave_up`)。NEWS は総試行が6回に達していれば `gave_up`、そうでなければ `retry`(次回の実行で再確保できる)
  - `permanent`: `failed`(ログ `notification.delivery.failed`。バウンス等の反映は events handler が担う)
  - `throttled` / `account`: 配信記録を `retry`(試行回数は増やさない)に戻し、その実行の以降の送信をやめる
- 古さ: NEWS は `now - firstSeenAt > 48時間`、SCHEDULE は `date` が `todayJst(now)` より前の `pending` イベントを、送らず `expired` にする(ログ `notification.event.expired`)
- スロットル: 送信ごとに `SEND_INTERVAL_MS`(既定1000)を空ける。1回の実行で送るのは最大200通で、残り時間が `timeout - 30秒` を切ったら終了する
- 完了: 全対象のユーザーの配信が終端になったイベントを `done` にする。対象が0人のイベントも `done` にする
- Idempotency & recovery: 実行が中断しても、再実行(起動の再試行、または翌朝)が `pending` のイベントと配信記録から続きを送る。SCHEDULE は当日の再実行だけが対象
- ログ: `notification.run`(件数の要約)、`notification.delivery.sent|retry|failed|gave_up`、`notification.event.detected|expired`。ユーザーはユーザー識別子で記録し、メールアドレスは記録しない

##### flags
- `readEnabled()`: SSM `notification/enabled` が `true` のときだけ有効。読めなければ無効(安全側)
- `readContact()`: SSM `notification/contact`(運営者の連絡先の表示)。空または読めなければ undefined。undefined のときは送信しない(要件 7.6 を満たせないため)
- `readUnsubscribeSecret()`: SSM `notification/unsubscribe-secret`。読めなければ送信しない
- 毎回の実行で読み、キャッシュしない(運営者が切り替えたら次回から反映)

#### Delivery events handler

##### Event Contract
- Subscribed: EventBridge の既定バスの `source: aws.ses`、`detail-type: ["Email Bounced", "Email Complaint Received"]`
- 処理: `detail.mail.tags.userId`(送信時に付けたタグ。SES のイベントではタグの値が文字列の配列で届くことがあるため、文字列でも配列(先頭の要素)でも読めるようにする)を読み、`deliverability = blocked` にする。タグが読み取れなければ、警告ログ `notification.deliverability.unreadable`(イベントの識別子のみ)を残して無視する。`Email Bounced` は恒久的なバウンス(`bounce.bounceType = Permanent`)のときだけ反映し、一時的なものは無視する
- Delivery: ベストエフォートで、遅延や順序の入れ替えがある。反映は冪等
- ログ: `notification.deliverability.blocked`(ユーザー識別子とイベント種別のみ。メールアドレスは出さない)

### Infra

#### NotificationStack

| Field | Detail |
|-------|--------|
| Intent | テーブル、定期ジョブ、SES 設定セットとイベント受信、権限を提供する |
| Requirements | 1.1, 1.4, 3.2, 6.4, 7.5, 7.7 |

- テーブル `resourceName(stage, 'notification')`(`pk`/`sk`、TTL `expiresAt`、GSI `pending-index`、オンデマンド、`removalPolicy(stage)`)
- 定期ジョブ Lambda(`notification-detector`、Node.js 24、メモリ256MB、タイムアウト5分。非同期の再試行は2回、イベントの最大保持は2時間)。環境変数: `FEED_TABLE_NAME`、`NOTIFICATION_TABLE_NAME`、`SECRETS_PARAMETER_PREFIX`、`SES_FROM_EMAIL`、`SES_CONFIGURATION_SET`、`SITE_BASE_URL`(`https://{CloudFront のドメイン}`)、`SEND_INTERVAL_MS`
- イベント受信 Lambda(`notification-delivery-events`)と、`aws.ses` の上記 detail-type を受けるルール
- SES 設定セットと、イベント送信先(EventBridge の既定バス。バウンスと苦情)。SES のリージョンは、スタックのリージョンと同じとする(`sesRegion` を別に指定した場合は、送信は可能だがイベントがそのリージョンのバスに届くため、本スタックは同一リージョンのみを対象にする)
- 権限(最小権限): 定期ジョブは feed テーブルの読み取り、通知テーブルの読み書き、`ssm:GetParameter`(`notification/*`)、`ses:SendEmail`(条件 `ses:FromAddress = SES_FROM_EMAIL`)。イベント受信は通知テーブルの `UpdateItem` のみ。Web の実行ロールには、通知テーブルの `GetItem` / `PutItem` / `UpdateItem` を、`dynamodb:LeadingKeys = ["SUBSCRIBER"]` の条件付きで付与する(検知記録と配信記録には触れられない。基盤ロールを `fromRoleArn` で取り込み、ポリシーは本スタック側に置く)
- `sesFromEmail` が未指定のとき、スタックは通知の送信を構成せず(定期ジョブを作らない)、Web の購読情報の保存先としてのテーブルだけを作る。この場合、運営者向け文書で送信開始前の設定を案内する

## Data Models

### Domain Model
- `Subscriber`: ユーザーごとの購読。`enabledSince` は「通知の対象にする新着の下限時刻」で、OFF → ON と初回登録で更新される
- `NotificationEvent`: 通知の対象1件の検知記録。NEWS は `url`、SCHEDULE は `url` と `date` の組が同一性(`eventId`)。`state` は `pending → done | expired`(`baselined` は検知済みの扱いで送らない)
- `Delivery`: 新着 × ユーザーの配信記録。`sent` は一度だけ
- Invariants: 同じ NEWS の `url`、同じ予定の `url` と `date` の組は、それぞれ1つの `NotificationEvent`。同じ `(eventId, userId)` は1つの `Delivery`。`pending` は `done` または `expired` のみに遷移する

### Data Contracts & Integration
- feed → notification: `FeedSnapshot`(`mode`、`items`、`sources`)を読み取りのみ。通知側は feed のキーや属性に直接依存しない
- notification → SES: `Mailer.send`。タグ `userId`、設定セット名
- SES → notification: EventBridge のイベント(`detail.mail.tags.userId`(文字列または文字列の配列)、`detail.bounce.bounceType`)

## Error Handling

### Error Strategy
- 通知設定の保存失敗、トークン不正、秘密の読み取り失敗は、画面で明示し、設定を変更前のまま保つ(要件 4.7、5.6)
- 定期ジョブの失敗は、Web の画面に影響しない(別の Lambda)。実行全体の失敗は、起動の再試行と、NEWS は翌朝の実行で続きから回復する(SCHEDULE は当日限り)

### Error Categories and Responses
- **ユーザー起因**(JSON の形式不正、トークン不正): 400。設定は変えない
- **システム起因**(DynamoDB の失敗、SSM の失敗): 500 と汎用メッセージ。ログに記録する。初回登録ミドルウェアは、失敗しても画面の表示を続ける
- **送信エラー**: Mailer のエラー分類に従い、再試行、失敗、実行の打ち切りに分ける(上記)
- **ビジネスロジック**: 通知が無効、feed が無効、連絡先や秘密が未設定のときは、何も送らず終了する(ログに理由を残す)

### Monitoring
- 構造化ログのイベント名: `notification.run`、`notification.event.detected`、`notification.event.expired`、`notification.delivery.sent|retry|failed|gave_up`、`notification.deliverability.blocked`、`notification.subscriber.created`、`notification.settings.changed`、`notification.unsubscribe`
- アラームは本仕様では設けない(運営者向け文書にログの確認方法を記載)

## Testing Strategy

### Unit Tests
- `eligibility`: OFF、`blocked`、`enabledSince` が検知時刻より後(登録前、再 ON 後)のユーザーが除外され、それ以外が含まれる(2.3、3.4、3.5、4.4、4.5、6.4)
- `mail`: 件名の種別、4要素、リンク、非公式と出典、配信停止リンク、連絡先、HTML エスケープ、タイトルの改行除去、`List-Unsubscribe`(2.4–2.6、5.1、7.6、7.9)
- `unsubscribe-token`: 正しい署名の検証、改ざん、別ユーザーの署名、不正な形式、秘密なし(5.5、5.6)
- `detect`: 取得成功の実績がない情報源は飛ばす、ベースライン作成時に通知しない、2回目の実行で同じ項目を検知しない、今日の予定だけを選び過去・未来の予定は選ばない、同じ予定を同じ日に2回検知しない、予定の日付変更は変更後の当日にだけ通知される、`mode` が `disabled` のとき何もしない、`readSnapshot` の失敗で何も記録しない(1.2、1.3、1.5、1.6、1.8、6.5、7.3)
- `deliver`: 一時的な失敗の再試行と上限、恒久的な失敗、`throttled` での打ち切り、中断後に `sent` のユーザーへ再送しない、リース内の `sending` を確保できない(3.1–3.3、6.1–6.3)
- `Mailer` の分類: SES のエラーから4種類への対応(6.2、6.3)

### Integration Tests
- `runNotification`(メモリストア + モック Mailer): 新着の検知から複数ユーザーへの送信まで、1件1通、重複実行で二重送信しない、古い新着の `expired`、通知の無効時に feed も SES も触らない、連絡先なしで送らない、送信上限と間隔(1.1、2.1–2.3、2.8、6.7、7.1、7.2)
- `Subscribers` + routes: 初回アクセスで ON 登録と `/notifications?welcome=1` への転送(1回だけ)、設定の切り替えと状態の表示、保存失敗で設定が変わらない、他のユーザーの設定を変更できない(4.1–4.7、4.9)
- 配信停止: GET は状態を変えない、POST で OFF、不正なトークンは変更せず案内、ログインなしで到達できる、`x-amz-content-sha256` なしの POST は拒否(5.2–5.7、5.9)
- events handler: 恒久的なバウンスと苦情で `blocked`、一時的なバウンスとタグなしは無視、冪等(6.4)
- 認証ゲート: `/notifications` は未ログインでログインへ転送される。`/unsubscribe` と `/notifications/client.js` は公開(4.8、5.7)

### Infra Tests
- `NotificationStack` のテンプレート: テーブルの TTL と GSI、定期ジョブの非同期再試行、毎朝7時(日本時間)のルール、設定セットとイベント送信先、IAM の `ses:FromAddress` 条件、Web ロールの権限が `GetItem` / `PutItem` / `UpdateItem` に限られ、`LeadingKeys` の条件で `SUBSCRIBER` のみに絞られていること、feed テーブルが読み取りのみであること(3.2、6.4、7.5、7.7)

## Security Considerations
- 配信停止トークンは HMAC 署名。秘密は SSM(SecureString)で、リポジトリに入れない。URL のトークンはログに出さない
- 設定変更の POST は JSON と `x-amz-content-sha256` を必須とし、クロスサイトのフォーム送信を拒否する。他のユーザーの設定は、リクエストにユーザー識別子を受け取らないことで変更できない
- メールアドレスは購読情報にだけ保存し、イベント、配信記録、ログに残さない。通知モジュール以外へ一覧を公開しない(要件 7.12)
- 送信は IAM の `ses:FromAddress` 条件で、運営者が管理する送信元にだけ許可する
- メールの文面は、公式サイトの本文や画像を含めず、項目のタイトルを HTML エスケープして埋め込む

## Performance & Scalability
- 利用者は少数を想定し、購読者の一覧と pending のイベントは Query で全件読む。1回の実行の送信は最大200通、1通あたり約1秒間隔(朝7時の1回に集中する)(SES のサンドボックスの上限に合わせた既定。本番アクセス後は `SEND_INTERVAL_MS` を下げられる)
- Web への影響は、通知モジュールのミドルウェアの DynamoDB 読み取りだけで、インスタンス内の短時間キャッシュで抑える

## Migration Strategy
- 通知は既定で無効(SSM `notification/enabled` 未設定)。運営者が SES の送信元認証と本番アクセスの申請、連絡先と署名の秘密の設定を終えてから `true` にする
- 導入前から登録済みのユーザーは、導入後の最初のアクセスで ON で登録され、案内画面が表示される。導入後に検知した新着だけが対象になる
- デプロイ順は Foundation → Feed → Notification。Foundation の環境変数 `NOTIFICATION_TABLE_NAME` は規約から導出する(通知スタックへの依存を作らない)。Foundation を先に更新すると、`CONNECTION_MODE=aws` の Web が通知テーブルの権限なしで起動するため、通知スタックのデプロイまでは初回登録の失敗が警告ログに出る(画面の表示は続く)
