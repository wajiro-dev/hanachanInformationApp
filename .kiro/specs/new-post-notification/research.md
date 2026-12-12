# Research & Design Decisions

## Summary
- **Feature**: new-post-notification
- **Discovery Scope**: Extension(info-feed の取得結果と auth-cognito のユーザー情報を使う機能追加)。SES 送信と配信停止は新規の外部連携を含むため、該当部分だけ公式資料で確認した(軽量な発見 + 外部連携の確認)
- **Key Findings**:
  - Web Lambda は CloudFront の OAC 経由で関数 URL(AWS_IAM)に接続しており、POST はブラウザが `x-amz-content-sha256`(本文の SHA-256)を付けないと拒否される。HTML の素のフォーム送信と、メールクライアントの RFC 8058 ワンクリック配信停止(`List-Unsubscribe-Post`)は、この要件を満たせない。そのため配信停止は、確認画面 + JavaScript の fetch(既存の認証画面と同じ方式)で実装し、`List-Unsubscribe-Post` は付けない。`List-Unsubscribe`(リンク)だけを付ける
  - SES v2 の `SendEmail`(Simple)は `Headers` で `List-Unsubscribe` を付けられる。また `EmailTags` を付けられ、SES のイベントに含まれるため、バウンスや苦情から宛先ユーザーを特定できる
  - SES のイベントは設定セットのイベント送信先として EventBridge(既定のイベントバス)へ送れる。`source: aws.ses`、`detail-type: Email Bounced` / `Email Complaint Received` で受けられる(ベストエフォート配信で、順序は保証されない)
  - info-feed の `FeedReader.readSnapshot` は項目の `url`、`firstSeenAt`、`source` と、情報源ごとの `lastSuccessAt`、全体の `mode` を返す。通知側は書き込みを一切せず、この読み取り契約だけで検知できる
  - info-feed の項目は 30 日で消え、消えた後に公式サイトに残っていれば再取得されて `firstSeenAt` が新しくなる。通知側の検知記録を 30 日より長く(90 日)保持しないと、同じ項目が再び新着として検知される

## Research Log

### SES の送信とイベント
- **Context**: 要件 2、6.4、7 で、メール送信、バウンス/苦情の検知、配信停止ヘッダーが必要
- **Sources Consulted**: AWS 公式ドキュメント(SES API v2 SendEmail、SES のヘッダー、EventBridge の SES イベント、Monitoring SES events using EventBridge)
- **Findings**:
  - SendEmail の Simple 形式は `Headers`(任意のヘッダー)、`ConfigurationSetName`、`EmailTags` を受け付ける。`From`、`To`、`Subject` などは `Headers` で指定できない
  - `List-Unsubscribe` と `List-Unsubscribe-Post` は各1回だけ指定できる
  - SES イベントは `Email Bounced`(恒久的なバウンス。一時的なものは再試行の後に失敗した場合のみ)と `Email Complaint Received` が EventBridge に届く。ベストエフォートで、順序は保証されない
  - 初期状態(サンドボックス)では、確認済みの宛先にしか送れず、送信数にも上限がある。本番アクセスの申請が必要
- **Implications**: 送信は SES v2(`@aws-sdk/client-sesv2`)。設定セットを作り、バウンスと苦情を EventBridge 経由で受けて、該当ユーザーの配信を止める。イベントは遅延・順序入れ替えがあり得るので、止める操作は冪等にする

### 配信停止の方式
- **Context**: 要件 5。ログインなしで停止でき、メールソフトの自動アクセスだけでは確定しないこと
- **Findings**:
  - 関数 URL(AWS_IAM)+ CloudFront OAC では、POST に `x-amz-content-sha256` が必要。メールクライアントのワンクリック配信停止(RFC 8058)は、このヘッダーを付けられない
  - 既存の認証画面は、JavaScript で本文の SHA-256 を計算して fetch する方式(`auth/client-script.ts`)で POST している
  - GET で状態を変えない(確認画面を表示するだけ)ことで、リンクの自動アクセス(スキャン)だけでは停止が確定しない(要件 5.9)
- **Implications**: 配信停止は「GET: 確認画面」→「JavaScript の POST: 確定」の2段階。トークンは HMAC 署名付きの不変なユーザー識別子で、期限なし(メールの配信停止リンクは長期間有効であるべきため)。`List-Unsubscribe-Post` は付けない。Gmail や Yahoo の一括送信者の要件(1日5,000通以上)は、この規模では対象外

### 新着検知の設計
- **Context**: 要件 1、3。重複なく、運用開始時と再有効化時に過去の項目を大量送信しない
- **Findings**:
  - info-feed の項目キーは URL で、同じ詳細ページは上書きされるため、予定の日付変更では新しい項目にならない(要件 1.8 を満たす)
  - 運用開始時の既存項目を新着にしない(要件 1.6)には、基準(ベースライン)の記録が必要。ただし info-feed が一度も取得に成功していない間にベースラインを作ると、最初の取得結果がすべて新着になってしまう。ベースラインは、情報源ごとに、取得に成功した実績ができた後で作る
  - 通知の無効期間や info-feed の無効期間が長かった後の再開で、古い項目を大量に送らないため、`firstSeenAt` から一定時間(48時間)を過ぎた項目は送らない(要件 6.7)
- **Implications**: 検知記録(イベント)を保持し、情報源ごとのベースラインを持つ。古さの判定は `firstSeenAt` を基準にする

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| 検知と送信を1つの定期 Lambda にまとめる(採用) | 30分ごとに、検知 → 対象ユーザーの決定 → 送信 → 状態更新を1回の実行で行う | 部品が少ない。Web Lambda と分離でき、表示に影響しない | 送信が長引くと次の実行と重なる | 同時実行数を1に制限し、配信記録の条件付き書き込みで重複を防ぐ |
| info-feed の収集の直後に通知を起動する | 収集 Lambda のイベントで検知する | 通知が最短で届く | feed → notification の逆向き依存になり、info-feed の責務を超える | 不採用(依存方向を守る) |
| DynamoDB Streams で検知する | feed テーブルの変更で検知する | リアルタイム | feed のスキーマと結合する。ストリーム設定が feed 側の変更を要する | 不採用 |
| SES の機能(契約リスト、配信停止の管理) | SES の購読管理を使う | 配信停止の画面とヘッダーが自動 | ユーザーの ON/OFF をサイトの画面で出す要件と二重管理になる。SES のリスト管理は設定が重い | 不採用(通知設定は DynamoDB を権威とする) |

## Design Decisions

### Decision: 通知の対象ユーザーと「さかのぼらない」規則
- **Context**: 要件 3.4、3.5、4.1。ONにした時点より前の新着を送らない
- **Alternatives Considered**:
  1. 新着ごとにユーザーとの組み合わせを事前に作る
  2. ユーザーの「ONにした時刻」(`enabledSince`)と新着の検知時刻を比べる
- **Selected Approach**: 2。`enabledSince <= event.detectedAt` のユーザーだけを対象にする。OFF にしても、再び ON にした時刻で `enabledSince` が更新されるので、OFF の間の新着は送られない
- **Rationale**: 組み合わせの事前作成が不要で、設定の切り替えだけで規則が成り立つ
- **Trade-offs**: 検知時刻とのわずかな競合(設定を切り替えた直後の実行)は、どちらの結果になっても要件を満たす

### Decision: 重複送信の防止は配信記録の条件付き書き込みで行う
- **Context**: 要件 3.1、3.2、3.3。実行の重複、中断、再実行
- **Selected Approach**: 新着ごと・ユーザーごとの配信記録(`DELIVERY#userId`)を作る。送信前に `attribute_not_exists` の条件付き書き込みで「送信中(リース付き)」を確保し、送信後に「送信済み」にする。リースが切れた「送信中」だけが再確保できる。同時実行数は1に制限する
- **Rationale**: 追加の仕組み(キューなど)を使わず、DynamoDB だけで同時実行と中断に耐える
- **Trade-offs**: SES への送信が成功した直後、記録の更新前に中断した場合は、リース切れの後に1通重複する可能性がある(非常にまれ。許容し、設計に明記する)

### Decision: 配信停止のトークンは HMAC 署名のユーザー識別子
- **Context**: 要件 5.5、5.6。ログインなしで本人だけを停止できる
- **Selected Approach**: `base64url(userId).base64url(HMAC-SHA256(secret, "unsubscribe:" + userId))`。署名用の秘密は SSM(SecureString)の `notification/unsubscribe-secret`
- **Rationale**: 保存が不要で、推測できず、メールの配信停止リンクに期限を持たせずに済む
- **Trade-offs**: 秘密を変更すると、過去のメールのリンクが無効になる(失効時は、ログインして通知設定から OFF にできる旨を表示する)

### Decision: 通知設定の初期登録は、ログイン後の最初の画面アクセスで行う
- **Context**: 要件 4.1、4.2。「初回ログイン時に ON」
- **Selected Approach**: 通知モジュールのミドルウェアが、ログイン済みの画面表示(GET、HTML)で、設定がなければ ON で作成し、その時だけ通知設定画面(ようこその案内付き)へ1回だけ転送する
- **Rationale**: 認証モジュール(auth-cognito)を変更せずに、「初回ログイン」を実現できる
- **Trade-offs**: 機能の導入前から登録済みのユーザーも、導入後の最初のアクセスで ON になる。導入後に検知した新着だけが対象で、案内の画面で OFF にできる。この挙動は運営者向け文書に記載する

## Risks & Mitigations
- SES が本番アクセスになるまで、確認済みの宛先にしか送れない — 運営者向け文書に申請手順を記載し、サンドボックスの間は送信エラー(宛先が未確認)を、そのユーザーの配信の失敗として記録して他のユーザーへ続ける
- EventBridge の SES イベントは遅延や欠落があり得る — バウンスの検知は補助。送信エラー(`MessageRejected` など)でも記録する。運営者がバウンス状況を確認できるログを残す
- 通知の送信元ドメインや独自ドメインの導入(後回し)で、送信元と配信停止リンクの URL が変わる — Revalidation Triggers に記載し、サイトの URL は設定(環境変数)で持つ
- info-feed の取得結果の形(`firstSeenAt`、`url`、`source`)が変わると検知が壊れる — info-feed 側の Revalidation Triggers で既に管理されている。検知のテストで契約を固定する

## References
- [SendEmail - Amazon SES API v2](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)
- [Email format, headers and attachments in Amazon SES](https://docs.aws.amazon.com/ses/latest/dg/header-fields.html)
- [Monitoring SES events using Amazon EventBridge](https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html)
- [Amazon SES events - EventBridge](https://docs.aws.amazon.com/eventbridge/latest/ref/events-ref-ses.html)
- [Using one-click unsubscribe with Amazon SES](https://aws.amazon.com/blogs/messaging-and-targeting/using-one-click-unsubscribe-with-amazon-ses/)

---

# ギャップ分析(/kiro-validate-gap)

対象: `new-post-notification`(要件・設計・タスク生成後の実装前チェック。既存コードと突き合わせた結果)

## 1. 現状調査の要点

- **機能の追加方式**: `FeatureModule`(`register(app, services)`)と `ServiceDefinition`(`createLocal` / `createAws`)が確立済み。`server.ts` の `modules` に追加する形で、通知も同じ方式に乗る
- **認証の受け渡し**: `getCurrentUser(c)` が `{ id, email }` を返す(`auth/index.ts`)。メールアドレスの控えとユーザー識別子はここだけで足りる
- **ゲート**: `auth/gate.ts` の `PUBLIC_PATHS`(完全一致)と `PUBLIC_PREFIXES`。`PUBLIC_PATHS` の中身を直接検証するテストは無く、2パスの追加でテストが壊れる心配は小さい
- **CSRF**: `auth/same-origin.ts` の `createSameOriginGuard` は auth 内部で、`allowedOrigin` を Cognito のリダイレクト URI から得る。通知側は再利用せず(逆向き依存になる)、JSON 必須 + `x-amz-content-sha256` 必須の方針で足りる
- **クライアントスクリプト**: `auth/client-script.ts` が「依存なしの自己完結関数をシリアライズして配信」「`crypto.subtle` で SHA-256 を付けて fetch」という前例。通知も同じ書き方でよい
- **feed 側**: `FeedReader.readSnapshot` と `createDynamoFeedStore(...).reader` は存在するが、`feed/index.ts` は `FeedReader` の型と `createFeedModule` しか公開していない。`isOfficialDetailUrl` は `feed/policy.ts` にあり、未公開
- **CDK**: `FeedStack` が「テーブル + `NodejsFunction` + EventBridge ルール + 基盤ロールを `fromRoleArn` で取り込み権限付与」の型を持つ。通知スタックはそのまま踏襲できる。`foundation-stack.ts` の実行ロールは既に `parameter/{prefix}*` の `ssm:GetParameter` を持つため、Web が署名の秘密を読むための追加権限は不要
- **ログ**: `request-log.ts` はパスのみ記録し、クエリ文字列は出さない。配信停止リンクのトークンがログに残る心配は無い
- **テストの置き場**: `app/test/<module>/` と `infra/test/*.test.ts`。`stack-wiring.test.ts` が複数スタックの結線を見ているため、通知スタックの追加時に追記が要る
- **依存**: `@aws-sdk/client-sesv2` は未導入(`app/package.json` に無い)。Cognito 用の SES 設定は `AuthStack` が `sesFromEmail` / `sesRegion` で持つ

## 2. 要件 → 既存資産のマップ

| 要件 | 既存資産 | ギャップ |
|------|----------|----------|
| 1 新着の検知 | `FeedReader.readSnapshot`、`FeedItem.firstSeenAt`、`SourceState.lastSuccessAt`、`FeedSnapshot.mode` | Missing: 検知記録とベースラインの保持。Constraint: feed の公開インターフェースが読み取り関数と URL 検証を出していない |
| 2 メール送信 | なし(SES は Cognito の認証メールだけ) | Missing: SES v2 クライアント、文面、送信アダプタ、設定セット |
| 3 重複送信の防止 | DynamoDB クライアントの生成方式(feed) | Missing: 条件付き書き込みによる確保とリース。Unknown: 重複送信の「ごくまれな窓」(下記 Research Needed 1) |
| 4 通知設定 | `FeatureModule`、`getCurrentUser`、`renderTopPage`、共通アカウントバー | Missing: 購読ストア、画面、API、初回登録ミドルウェア。Constraint: 登録順(auth → notification → feed) |
| 5 配信停止 | `PUBLIC_PATHS`、`client-script` の前例 | Missing: トークン署名、公開パス2つ、確認と確定の2段階。Constraint: OAC で POST に SHA-256 が必要 |
| 6 送信失敗時 | feed の `backoff.ts` の考え方 | Missing: 再試行の状態管理、SES イベントの受信 |
| 7 運営・法令 | `feed/collector/flags.ts`(SSM を毎回読む) | Missing: 通知用の運営者設定(有効、連絡先、秘密)、運営者向け文書 |

## 3. 実装アプローチの選択肢

### Option A: 既存の feed / auth モジュールを拡張する
- 通知設定を auth の画面に、検知を feed の収集 Lambda に足す
- ✅ 新しいスタックや Lambda が要らない
- ❌ 責務が混ざり、`structure.md` の「依存方向は auth → feed → notification」に反する(feed が notification を呼ぶ形になる)。feed の収集は 6 時間以上の間隔で、通知の再試行や送信間隔の管理と周期が合わない
- 評価: 不適

### Option B: 新しい `notification` モジュールとスタックを作る(現在の設計)
- `app/src/notification/`、`NotificationStack`、2つの Lambda を新設し、既存部分は最小の接続変更だけにする
- ✅ 境界が明確。Web と定期ジョブの権限を分けられる。feed への書き込みも不要
- ❌ 新規ファイルが多い(設計では約30ファイル)。接続のために既存6ファイルを触る
- 評価: 推奨

### Option C: 検知だけ feed に寄せ、送信は notification に置く(ハイブリッド)
- feed 収集の成功時にイベントを発行し、通知が受ける
- ✅ 通知の反映が早い
- ❌ feed → notification の逆向き依存になり、info-feed の「責務の外」を変える。EventBridge のバス設計が増える
- 評価: 今は不要(30分間隔のポーリングで十分)。将来、遅延が問題になったら検討

## 4. 既存コードへの接続変更(影響範囲)

| ファイル | 変更 | 影響 |
|----------|------|------|
| `app/src/auth/gate.ts` | `PUBLIC_PATHS` に2パス | auth-cognito の再確認(許可リストの変更。配信停止だけを公開) |
| `app/src/feed/index.ts` | `createFeedReader`、`isOfficialDetailUrl`、型の再エクスポート | 既存の挙動は変えない。info-feed 側の再確認は不要(追加のみ) |
| `app/src/views/top-page.ts` | アカウントバーにリンク | `app/test/views/top-page.test.ts` と、`/` を描画する各テストの期待値を更新 |
| `app/src/config/schema.ts` / `load-config.ts` | `notificationTableName` を必須に | `app/test/config/load-config.test.ts`、`services/registry.test.ts`、`auth/provider.test.ts` の `AwsSettings` の組み立てを更新(feed 追加時と同じ手間) |
| `app/src/server.ts` | モジュールの登録(順序が重要) | 既存の起動テスト |
| `infra/lib/foundation-stack.ts`、`stage.ts`、`bin/infra.ts` | 環境変数、スタック名、スタック追加 | `foundation-stack.test.ts`、`stack-wiring.test.ts` |

## 5. 複雑さとリスク

- **工数: L(1〜2週間)**。新規ファイルが多く、外部連携(SES、EventBridge、SSM)が3つある。ただし、パターン(モジュール、ストア、スタック、スクリプト)はすべて既存に前例がある
- **リスク: Medium**。SES の本番アクセス、バウンスのイベント経路、配信停止の OAC 制約が新規の論点。いずれも設計で方針を決めており、既存の構造を壊す変更は無い

## 6. 設計・実装で見つかった注意点(要対応または要確認)

1. **SES のリージョンとイベントの経路(Constraint)**: `AuthStack` は `sesRegion` を別に指定できるが、通知は「SES のリージョン = スタックのリージョン」を前提にしている(バウンスのイベントが同じリージョンの EventBridge に届くため)。`sesRegion` を別リージョンにした環境では、バウンスの反映が動かない。設計に明記済みだが、`infra/bin/infra.ts` で「`sesRegion` がスタックのリージョンと異なる場合は通知の送信設定を作らない、または失敗させる」検証を入れるのが安全
2. **送信元アドレスが `sesFromEmail` の共用(Unknown)**: Cognito の認証メールと通知メールが同じ送信元になる。SES の識別子の認証は1回で済むが、配信停止リンクを含む通知メールと認証メールで、送信の評判(苦情率)が共有される。許容できるか(別アドレスにするか)は運営者の判断
3. **ローカル開発の動き(Gap)**: 設計では購読ストアのメモリ実装は用意するが、定期ジョブ(検知と送信)をローカルで動かす手段は無い。テストでは検証できるが、画面の確認だけならローカルで足りる。送信まで確かめるには、運営者が dev ステージの SES で確認する必要がある(`operations.md` に手順を書く)
4. **`FoundationStack` の環境変数追加の影響(Constraint)**: `NOTIFICATION_TABLE_NAME` を必須にすると、Foundation を先にデプロイした時点で Web は新しい変数を持つが、通知テーブルは存在しない。設計の「Migration Strategy」のとおり、初回登録の失敗は画面の表示を妨げない形(警告ログ)にする。ただし、`loadConfig` が必須チェックで起動を拒否するのは「変数が無いとき」だけなので、変数があれば起動は成功する
5. **`@aws-sdk/client-sesv2` の版(Research Needed)**: `3.1174.0` が公開済みで、7日以上経っているか未確認。導入時に `npm view` で確認し、無ければ最も近い版に固定する

## 7. Research Needed(設計・実装へ持ち越す項目)

1. **二重送信の窓**: SES 送信成功の直後、配信記録を更新する前に Lambda が中断したとき、リース切れ(10分)の後に1通重複する。許容するか、送信前に「送信予定」を記録して送信後に確認する方式にするか。メールの `Message-ID` を決定的にしても SES は重複排除しない
2. **SES イベントの詳細な形**: `detail.mail.tags.userId` と `detail.bounce.bounceType` のパスが、EventBridge 宛の SES イベントの実際のスキーマと一致するか。実装時に公式のスキーマで確認する(`events/handler.ts` のテスト用サンプルも同じ根拠で作る)
3. **CDK の SES 設定セットとイベント送信先**: EventBridge をイベント送信先にする CDK の API(`ses.ConfigurationSetEventDestination` の対応状況)が、現在の `aws-cdk-lib` 2.278.0 で使えるか。使えない場合は L1 構成要素(`CfnConfigurationSetEventDestination`)に切り替える
4. **特定電子メール法の表示事項**: 通知が広告・宣伝を含まない情報提供メールである前提で、送信者の氏名または名称、連絡先、配信停止の方法の表示を設計に入れている。表示すべき連絡先の形(メールアドレスで足りるか)は、運営者の判断(法務確認は本仕様の範囲外)
5. **`/notifications?welcome=1` の転送の副作用**: 初回アクセスが API 呼び出しや画像取得などの `GET` のとき(`accept` が HTML でない場合)は転送しない設計だが、ブラウザの先読みや、ブックマークからの `/news` 以外の画面で転送が起きたときの体験を、実装時に手元で確認する

## 8. 設計フェーズへの推奨

- 設計はほぼ現行のとおり **Option B** で進める。要件・設計・タスクの変更は不要
- 次の2点は設計・タスクに小さく反映するとよい(任意)
  - `infra/bin/infra.ts` の検証: `sesRegion` がスタックのリージョンと異なるときの扱い(上の注意点 1)
  - タスク 7.3 に、この検証を含める
- 実装前の準備: SES の送信元アドレスの認証(サンドボックスでも宛先の認証が必要)、SSM の `notification/*` の用意

---

# 変更記録: 送信タイミングと SCHEDULE の扱い(ユーザー指示による改訂)

- **送信頻度**: 30分間隔のポーリングをやめ、毎朝日本時間の7時(UTC 22時)に1日1回だけ検知と送信を行う。本ファイルの以前の記述にある「30分ごと」「同時実行数1」「30分から始まるバックオフ」は、この改訂で置き換わっている(設計は `design.md` が最新)
- **NEWS**: 前回の7時以降に検知した新着すべてを、1件1通で送る。ベースラインと48時間の古さの上限は変えない
- **SCHEDULE**: 「新しく追加された予定」ではなく、「その日(日本時間)の予定」を当日の7時に1件1通で送る。キーは URL と日付の組。日付が変わった予定は、変更後の当日に通知される。7時より後に追加された当日の予定は、その日は通知しない。月替わりに大量の予定が一度に新着になる問題は、この変更で解消した
- **再試行**: 実行内で最大3回(5秒、30秒の待ち)。NEWS は残りを翌朝に回し、SCHEDULE は当日限りで諦める。起動の失敗は Lambda の非同期再試行(2回)で補う
- **留意点**: 7時の時点の情報は、info-feed が最後に取得した結果に依存する(取得間隔は6〜24時間)。取得が6時間おきなら、6時台に公式サイトへ載った NEWS は翌朝の通知になる場合がある
