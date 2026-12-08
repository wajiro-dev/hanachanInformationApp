# Implementation Plan

- [ ] 1. 基盤: 依存・共通定義・設定
- [x] 1.1 収集と保存に必要な依存パッケージとテスト用フィクスチャを用意する
  - HTML 解析、robots.txt 判定、DynamoDB クライアントのパッケージをアプリに追加する(既存の `@aws-sdk` と版を揃えて固定)
  - NEWS と SCHEDULE の最小 HTML(正常な項目、日付なし・リンク不正の項目、他メンバー向け項目を含む)を、テスト用フィクスチャとして置く
  - 依存の追加後も既存のビルドと単体テストが通り、フィクスチャが読み込める
  - _Requirements: 2.1_

- [x] 1.2 取得元・上限・保持日数などの共通定義と、日本時間の日付ユーティリティを作る
  - 項目と取得状態の型、取得元(公式サイトの2 URL と許可ホスト)、表示上限30、保持30日、最小試行間隔、バックオフ上限の定数を定義する
  - 公式の詳細ページ URL かを判定する検証関数と、日本時間の「今日」(`YYYY-MM-DD`)と日時表記の純粋関数を用意する
  - UTC 15:00 を境に日本時間の日付が変わること、月末・年末の境界、`javascript:` や他ホストの URL が拒否されることを単体テストで確認できる
  - _Requirements: 2.2, 7.3, 8.1, 8.2_

- [x] 1.3 設定に取得結果テーブル名を追加する
  - AWS 接続モードでは `FEED_TABLE_NAME` を必須にし、ローカルでは不要のままにする
  - 設定の読み込みテストを更新し、AWS モードで未設定ならエラー、ローカルでは通ることを確認できる
  - _Requirements: 4.1_

- [ ] 2. データ層: 取得結果の保持
- [x] 2.1 (P) 読み取り・書き込みの契約とローカル用メモリ実装を作る
  - 読み取り専用の契約(スナップショット取得)と書き込み契約(ゲート、状態、項目の upsert)を分けて定義し、サービス登録に載せる
  - ローカル用は、有効状態と、架空であることを明記した例示項目(NEWS と、今日を基準にした SCHEDULE)を返す
  - ローカル接続モードでスナップショットを取得でき、同じリンクの項目を2回保存しても1件のままである
  - _Boundary: FeedStore_
  - _Depends: 1.2_
  - _Requirements: 2.2, 3.7, 4.1, 8.9_

- [x] 2.2 (P) DynamoDB 実装を作る
  - リンク URL を項目キーとした upsert、初回のみ設定する初回取得時刻、取得ごとに更新する最終取得時刻と期限(TTL)を実装する
  - 取得状態とゲートは期限なしで保持し、読み取り時は項目・状態・ゲートを1回の Query で返し期限切れ項目を除外する
  - SDK のモックで、同じ URL を2回保存しても1件で初回取得時刻が変わらないこと、期限が付くこと、期限切れ項目がスナップショットに出ないことを確認できる
  - _Boundary: FeedStore_
  - _Depends: 1.2_
  - _Requirements: 2.2, 3.7, 4.5, 8.9_

- [ ] 3. 収集の部品
- [x] 3.1 (P) 対象表記の判定を作る
  - タイトルを正規化し、最初の「※」より後ろだけを区切り文字で分割して、大場花菜または＝LOVE に一致すれば対象にする
  - 「※」がなければグループ全体向けとして対象にし、他メンバーのみは除外する。「※」より前の名称は判定に使わない
  - 設計の単体テストケース(含む、全角半角の＝LOVE、他メンバーのみ、「※」なし、本文中に大場花菜があり対象が他メンバーのみ)がすべて通る
  - _Boundary: TargetFilter_
  - _Requirements: 2.4, 2.5, 2.6, 2.7, 2.8_

- [x] 3.2 取得元アダプタの契約と共通検証を作る
  - 解析結果と読み取り問題の型、リンク形式(`/news|schedule/detail/数字` と取得元種別の一致)と日付の実在の共通検証、絶対 URL の組み立てを実装する
  - 読み取れない項目は問題として返し、項目には含めない(本文は問題に含めない)
  - 不正なリンク・存在しない日付が問題として分類され、項目に出ないことを単体テストで確認できる
  - _Boundary: SourceAdapter_
  - _Depends: 1.2_
  - _Requirements: 2.2, 2.3, 2.9, 7.4_

- [x] 3.3 (P) NEWS の解析を作る
  - 一覧の各項目から、タイトル、日付(`YYYY.MM.DD`)、カテゴリ、リンクの4要素だけを読み取る
  - フィクスチャから期待どおり4要素が得られ、日付なし・リンク不正の項目が問題に入り項目に入らない
  - _Boundary: NewsAdapter_
  - _Depends: 3.2_
  - _Requirements: 2.1, 2.2, 2.3, 2.9, 7.4_

- [x] 3.4 (P) SCHEDULE の解析を作る
  - 見出しの年月と日セルの日から `YYYY-MM-DD` を組み立て、セル内の項目ごとにカテゴリ・タイトル・リンクを読み取る(当月のみ、月送りの取得はしない)
  - 同じ日の複数項目、項目なしの日が正しく扱われ、存在しない日付が `invalid_date` として拒否される
  - _Boundary: ScheduleAdapter_
  - _Depends: 3.2_
  - _Requirements: 2.1, 2.2, 2.3, 2.9, 7.4_

- [x] 3.5 (P) 次回試行時刻の計算を作る
  - 失敗回数に応じて間隔を倍々に広げ、24時間を上限とする純粋関数を実装する
  - 失敗回数ごとの次回試行時刻と24時間の上限が単体テストで確認できる
  - _Boundary: Backoff_
  - _Depends: 1.2_
  - _Requirements: 6.5_

- [x] 3.6 (P) 礼儀正しい取得処理を作る
  - 連絡先入りの User-Agent、10秒タイムアウト、2MB 上限、同一ホスト内のみ最大2回のリダイレクトを実装し、リトライはしない
  - robots.txt を実行ごとに1回取得して判定する(404 は許可、ネットワーク失敗と 5xx は不許可)。取得先は定義済みの2 URL に限る
  - フェイクの fetch で、User-Agent に連絡先が含まれる、他ホストへのリダイレクト拒否、サイズ超過、robots.txt の 404 と 5xx の扱いが確認できる
  - _Boundary: HttpFetcher_
  - _Depends: 1.1, 1.2_
  - _Requirements: 4.3, 4.4, 4.6, 7.3_

- [ ] 4. 収集の組み立て
- [x] 4.1 収集1回分の手順を作る
  - 無効または連絡先なしならゲートを無効で記録して外部アクセスなしで終了し、有効なら情報源ごとに間隔保護・robots 確認・取得・解析・絞り込み・保存・状態更新を独立して行う
  - 失敗は失敗回数とバックオフを更新し、0件解析は項目を更新せず形式不一致として記録する。robots 禁止は失敗回数を増やさず記録する。読み取れない項目と各結果は構造化ログに残す
  - フェイクの取得処理と保存で、無効時に外部アクセス0回、対象の項目だけが保存される、0件解析で項目不更新、robots 禁止で取得しない、連続失敗で次回試行時刻が延びる、最小間隔内の再実行で取得しない、が確認できる
  - _Boundary: runCollection_
  - _Depends: 2.1, 3.1, 3.3, 3.4, 3.5, 3.6_
  - _Requirements: 2.9, 4.1, 4.2, 4.3, 5.2, 5.3, 6.1, 6.4, 6.5_

- [x] 4.2 運営者設定の読み取りと収集 Lambda のエントリーポイントを作る
  - SSM から自動取得の有効・無効(`true` のときだけ有効、未設定・エラーは無効)と連絡先をキャッシュなしで読む
  - 環境変数を検証し、AWS の依存を組み立てて収集の手順を呼ぶ。検証失敗はエラー終了する
  - SSM のモックで有効・無効・エラーの各ケースが期待どおり判定され、必須の環境変数が欠けるとエラーになる
  - _Boundary: Collector handler, flags_
  - _Depends: 2.2, 4.1_
  - _Requirements: 4.4, 5.1, 5.3_

- [ ] 5. 画面
- [x] 5.1 (P) 画面ごとの表示状態を決める処理を作る
  - スナップショットと情報源から、無効、未取得、0件、一覧、エラーを決める。NEWS は新しい順(同日は初回取得の新しい順)で30件、SCHEDULE は今日(日本時間)以降を近い順(同日はリンク順)で30件に絞る
  - 最終取得日時と失敗の注記は情報源ごとに判定し、読み取り例外はエラー状態として返す(ログは出す)
  - 設計の NEWS・SCHEDULE の単体テストケース(今日を含み昨日以前を除く、全件過去なら0件、NEWS の失敗が SCHEDULE に影響しない、上限の省き方)がすべて通る
  - _Boundary: FeedService_
  - _Depends: 1.2, 2.1_
  - _Requirements: 1.3, 3.1, 3.4, 3.5, 3.6, 5.2, 6.2, 6.3, 8.1, 8.2, 8.5, 8.6, 8.7_

- [x] 5.2 (P) トップページのレイアウトを本文差し替え式に変更する
  - 非公式表示とアカウントバーは維持し、本文を呼び出し側から受け取る形にして、既存のテストを追従させる
  - 既存のトップページ関連のテストが新しい形で通る
  - _Boundary: 共通レイアウト_
  - _Requirements: 7.1_

- [x] 5.3 両画面共通のレイアウトを作る
  - 非公式である旨、現在の画面を示す NEWS / SCHEDULE の相互リンク、出典、最終取得日時、失敗の注記を表示する
  - 状態ごとの区画(一覧、0件、未取得、無効、エラー)を作り、該当なし・未取得・エラーでは画面に対応する公式ページ、無効では公式の NEWS と SCHEDULE へのリンクを出す
  - 外部由来の文字列はエスケープし、リンクは検証済みの公式 URL のみ、外部リンクには `target="_blank"` と `rel="noopener noreferrer"` を付けて別タブで開く。スマートフォン幅向けの viewport と1カラム CSS を含む
  - 各状態の描画結果に必要な文言とリンクが含まれ、不正な URL の項目は描画されないことをテストで確認できる
  - _Boundary: FeedLayout_
  - _Depends: 5.1, 5.2_
  - _Requirements: 1.3, 1.4, 1.6, 3.4, 3.6, 5.2, 6.2, 6.3, 7.1, 7.2, 7.5, 8.5, 8.7_

- [x] 5.4 NEWS と SCHEDULE の項目リストを作る
  - 各項目にタイトル、日付、カテゴリ、公式サイト上の元ページへのリンクを表示し、リンクは別タブで開く
  - SCHEDULE には、状態にかかわらず当月分のみである旨の注記を常に表示する
  - 項目リストの描画に4要素が含まれ、SCHEDULE の注記が全状態で出ることを確認できる
  - _Boundary: NewsPage, SchedulePage_
  - _Depends: 5.3_
  - _Requirements: 3.2, 3.3, 7.4, 8.3, 8.4, 8.8_

- [ ] 6. インフラ
- [x] 6.1 (P) 取得結果テーブル・収集 Lambda・定期起動のスタックを作る
  - TTL 属性付きのオンデマンドテーブル、収集 Lambda(Node.js 24、256MB、60秒、ログ保持1か月)、`rate(N hours)` のルールを定義し、N は6〜24の整数として合成時に検証する
  - 収集 Lambda にはテーブルの読み書きと `feed/*` パラメーターの取得だけを許可し、ステージ設定と CDK アプリにスタックを追加する
  - テンプレートのテストで、TTL 属性、`rate` の範囲検証(5 はエラー)、IAM の範囲が確認できる
  - _Boundary: FeedStack_
  - _Depends: 4.2_
  - _Requirements: 4.2, 4.5, 5.1_

- [ ] 7. 統合
- [x] 7.1 基盤スタックの変更と Web の読み取り権限を結ぶ
  - 基盤の Lambda に `FEED_TABLE_NAME` を設定し、実行ロールを公開して、フィードのテーブルの読み取りのみを付与する(書き込みは付けない)
  - 基盤・フィードのテンプレートのテストで、Web ロールが読み取りのみであること、環境変数が設定されることが確認できる
  - _Boundary: FoundationStack, FeedStack(統合)_
  - _Depends: 1.3, 6.1_
  - _Requirements: 4.1, 4.5_

- [x] 7.2 画面のルートをアプリに結ぶ
  - `/` を NEWS 画面への転送に置き換え(基盤側の `/` は削除し `/healthz` のみ残す)、`/news` と `/schedule` を追加して、サーバーのモジュールに登録する。表示は読み取り契約のみに依存し、収集コードを読み込まない
  - 認証系を含む `/` を使う既存テストを新仕様に追従させる
  - 統合テストで、`/` が `/news` へ 302、両画面で一覧と相互リンクが表示される、読み取り例外でも 200 でエラー区画が表示される、`/healthz` が影響を受けない、未ログインでは認証ゲートが 302 を返す、が確認できる
  - _Boundary: FeedRoutes, server 組み立て(統合)_
  - _Depends: 2.1, 5.4_
  - _Requirements: 1.1, 1.2, 1.5, 1.6, 4.1, 8.8_

- [ ] 8. 検証と運営者向け文書
- [x] 8.1 運営者向け文書を作る
  - 情報源ごとの利用条件、個人利用に限る運用前提、有効化前の確認事項(利用条件、robots.txt、公開範囲)、有効・無効の切り替え手順、連絡先の設定、手動実行、ログの検索例を記載する
  - 文書だけで、既定が無効であることと有効化の手順を追える
  - _Boundary: 運営者向け文書_
  - _Depends: 4.2, 6.1_
  - _Requirements: 5.1, 5.4, 5.5, 7.6_

- [x] 8.2 ローカルでのエンドツーエンド確認と全体回帰を行う
  - 全体のビルド・Lint・単体・統合テストを実行する
  - `docker compose up` でログイン後に `/` が NEWS 画面になり、例示データ、非公式表示、出典、取得日時が出ること、SCHEDULE 画面へ移動でき今日以降の予定が近い順に並ぶことを確認する
  - 幅 375px で両画面が横スクロールなしで読めることを確認する
  - 全テストがパスし、上記の画面確認結果が記録できる
  - _Depends: 7.1, 7.2, 8.1_
  - _Requirements: 1.1, 1.4, 1.5, 1.6, 7.1, 7.2, 8.1_

## Implementation Notes

- 3.6: `fetchPage` は許可した2 URL 以外で例外を投げる。`run-collection` は固定の `SOURCE_URLS` のみを渡すこと。リダイレクト上限超過と Location 欠落は `redirect_off_host` として返る
- 3.5: `nextAttemptAt(now, consecutiveFailures, baseIntervalMs)` は「今回の失敗を加算後の失敗回数」を渡す。基準間隔には `MIN_ATTEMPT_GAP_MS` を使う想定
- 3.2: `buildItem(kind, raw)` が共通検証。アダプタは日付要素だけを渡し、本文を hint に漏らさない
- 2.1/2.2: 収集 Lambda は `createDynamoFeedStore(client, table).writer` を使う(`reader.ts` の `feedStoreDefinition` は Web 用の reader のみ)
- 3.1: 密着した2つ目の「※」(`※A ※大場花菜`)は false(取りこぼし側に倒れる)
- 4.1: `runCollection(deps)` の deps は `now`/`writer`/`createFetcher(contact)`/`readAutoFetchMode`/`readContact`/`adapters`/`logger`。`readContact` の例外は伝播する。4.2 の `flags.readContact` は SSM エラー時に `undefined` を返し、連絡先なし(=無効扱い)にすること
- 4.1: `robots_blocked` でも `lastAttemptAt` を更新し、最小間隔の保護で robots.txt への再アクセスを抑える
- 4.2: 収集 Lambda は `app/dist/feed/collector/handler.js` の `handler`(エントリー `app/src/feed/collector/handler.ts`)。環境変数は `FEED_TABLE_NAME`/`SECRETS_PARAMETER_PREFIX`/`FEED_INTERVAL_HOURS`(6〜24)/`AWS_REGION`。logger の stage が `prod` 固定なので、6.1 で `STAGE` 環境変数を渡すか許容するか判断する
- 5.2: `renderTopPage(user, mainContent)` の `mainContent` は未エスケープの信頼済み HTML。非公式表示は `<main>` の外に常に出る。`<title>` は `SITE_NAME` 固定(5.3 で必要なら任意引数を追加)
- 5.3: `renderFeedPage({ user, source, view, renderItems })`(`app/src/feed/views/feed-layout.ts`)。`renderItems` は items 状態でのみ呼ばれ、描画可能な項目だけを受け取る。`renderItemLink(item)`/`isRenderableItem` を共有。5.4 で SCHEDULE 当月分注記(8.8)を全状態で出すため、`notice?: string`(固定の信頼済み HTML)を全状態で出力するスロットを追加すること
- 6.1: `FeedStack`(`infra/lib/feed-stack.ts`)は `table` を公開し、Foundation に依存しない。テーブル名は `resourceName(stage,"feed")`。CDK スタック ID は `Feed`。`feedIntervalHours` の既定は 6。収集 Lambda は DynamoDB `grantReadWriteData` + `feed/*` の `ssm:GetParameter` のみ
- 7.1: Feed は `webRole`(Foundation の実行ロール)を props で受け取り `fromRoleArn` で読み取り権限を付与する。Foundation は Feed に依存せず、ロール ARN の Export が増えるためデプロイは Foundation が先(`cdk deploy --all` は依存順に処理)
- 7.2: `/` は feed モジュールが 302 `/news` を返す(基盤は `/healthz` のみ)。ローカルのメモリストアは記録なしでも各情報源を ok(取得日時=読み取り時刻)で返し、例示項目が即表示される
- 8.2: 確認結果(2026-12-06): typecheck/lint/test(app 467、infra 76)/build が通過。`docker compose up --build` で未ログインの `/` は 302 `/login`、ローカル Google ログイン後に `/news` へ遷移し、例示項目・非公式表示・出典・最終取得日時(JST)が表示。SCHEDULE は当月分のみの注記と今日の例示予定を表示。幅 375px の iframe で `/news` と `/schedule` の scrollWidth=clientWidth=375(横スクロールなし)
- 最終検証: GO(警告のみ)。任意対応: (1) target-filter で閉じ括弧付きの「※＝LOVE）」は取りこぼす(安全側、`excluded` ログで監視)、(2) 収集 Lambda のログの stage は `prod` 固定を許容、(3) 基盤ロールの SSM 読み取りが `${prefix}*` と広い(platform-foundation 側で最小化を検討)
- 変更(2026-12-09): 公式サイトへの外部リンクはすべて別タブ(`target="_blank"` + `rel="noopener noreferrer"`)で開く。要件 3.3 / 8.4、設計(FeedLayout の `externalLink`)、タスク 5.3 / 5.4 を更新済み
