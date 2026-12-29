# Research & Design Decisions: ai-chatbot

## Summary
- **Feature**: `ai-chatbot`
- **Discovery Scope**: Extension(既存の Web アプリへの機能モジュール追加)+ 外部サービス(Bedrock)連携を含むため、外部依存は全面調査
- **Key Findings**:
  - 日本語の安全性フィルターは Guardrails の **Standard tier が必須**(Classic tier は英・仏・西のみ)。Standard tier はクロスリージョン推論が必須で、東京では `APAC Guardrail v1:0` プロファイルを使う(推論は APAC 圏内で分散される)。単語フィルターとグラウンディングチェックは Standard tier でも日本語非対応
  - 東京リージョンから、日本国内(東京・大阪)に閉じるクロスリージョン推論プロファイル(`jp.` 接頭辞)で Claude Haiku 4.5 / Sonnet 4.5 を呼べる。IAM はプロファイル ARN と、東京・大阪の基盤モデル ARN(`bedrock:InferenceProfileArn` 条件付き)の両方に許可が要る
  - 応答の逐次表示には、Lambda を `RESPONSE_STREAM` モードにし、Lambda Web Adapter に `AWS_LWA_INVOKE_MODE=response_stream` を渡す必要がある。CloudFront(OAC)+ 関数 URL(AWS_IAM)経由でも動作する。現状の基盤は `BUFFERED` のため、基盤スタックの変更が要る

## Research Log

### 日本語の安全性フィルター(Guardrails)
- **Context**: 要件 4(範囲制限・安全性)を、日本語の質問・回答に対して機能させたい
- **Sources Consulted**: AWS ドキュメント「Languages supported by Amazon Bedrock Guardrails」「Safeguard tiers for guardrails policies」、AWS 日本語ブログ「Amazon Bedrock Guardrails が日本語に対応しました」、料金ページ
- **Findings**:
  - コンテンツフィルター(プロンプト攻撃を含む)と拒否トピックは、Standard tier で日本語が「最適化済み・対応」。Classic tier は英・仏・西のみ
  - Standard tier はクロスリージョン推論が必須。東京では APAC のガードレールプロファイルになる
  - 単語フィルターとグラウンディングチェックは日本語非対応(2026-12 時点のブログ記載)。本設計では使わない
  - 料金はフィルターごとの従量課金(コンテンツフィルター・拒否トピックは各 $0.15 / 1,000 テキスト単位)
  - `ConverseStream` は `guardrailConfig.streamProcessingMode` が `sync`(評価後に返す)か `async`(先に返し並行評価)。介入時は `stopReason` が `guardrail_intervened` になる。`guardContent` ブロックで評価対象の入力を限定できる
- **Implications**: ガードレールは Standard tier で作る。要件 4.6(違反した回答を表示しない)のため `sync` を採用する。ユーザーの質問だけを `guardContent` で評価対象にし、根拠データ(システムプロンプト側)は入力評価に含めない。質問・回答が APAC 圏内で処理される点を、公開前確認と文書に残す

### モデルと推論プロファイル
- **Context**: 日本リージョンで使え、低コストで日本語に強く、データを日本国内に閉じたい
- **Sources Consulted**: AWS ブログ「Introducing Amazon Bedrock cross-Region inference for Claude Sonnet 4.5 and Haiku 4.5 in Japan and Australia」(2025-10-31)、モデル提供状況の一覧ページ(第三者。参考値)
- **Findings**:
  - 東京発の Japan CRIS は東京と大阪に振り分ける。プロファイル ID は `jp.anthropic.claude-sonnet-4-5-20250929-v1:0` の形(Haiku 4.5 も同形式)
  - IAM は、(1)プロファイル ARN(`arn:aws:bedrock:ap-northeast-1:<account>:inference-profile/jp....`)への実行許可、(2)東京・大阪の基盤モデル ARN への許可(`bedrock:InferenceProfileArn` 条件付き)の2文が要る
  - 第三者サイトには新しいモデルの記載もあるが、公式の提供状況・単価は変わりやすく、本調査では確認しきれない
- **Implications**: モデル ID は CDK のコンテキスト(`chatModelId`)で指定し、既定は Haiku 4.5 の `jp.` プロファイルとした(**実装後の変更: このアカウントでは Anthropic の利用目的フォームが未提出で呼べなかったため、既定を Amazon Nova 2 Lite の `jp.amazon.nova-2-lite-v1:0` に変更した。東京・大阪に振り分ける**)。`jp.` 接頭辞のプロファイルだけを許可し、IAM のモデル ARN はそこから導出する。最終的なモデル選定・単価・利用規約の確認は実装前の確認事項(要件 7.1)とする

### 応答ストリーミングの経路
- **Context**: 要件 1.4(逐次表示)を、CloudFront → 関数 URL(AWS_IAM, OAC)→ Lambda Web Adapter → Hono の経路で実現する
- **Sources Consulted**: Lambda Web Adapter ユーザーガイド「Response Streaming」、AWS Compute Blog、関数 URL + CloudFront + LWA の実装例
- **Findings**:
  - 関数 URL の `InvokeMode` を `RESPONSE_STREAM` にし、LWA に `AWS_LWA_INVOKE_MODE=response_stream` を渡す。両者は一致させる
  - LWA の圧縮(`AWS_LWA_ENABLE_COMPRESSION`)はストリーミングと併用できない(本アプリは未使用)
  - OAC 経由の POST は本文の SHA-256(`x-amz-content-sha256`)が必要。既存の通知設定のクライアントが同じ方式で実装済み
  - 現状の基盤は `BUFFERED`。モードを変えると全ルートがストリーミング経路を通るが、小さな応答では挙動は変わらないはず(要検証)
- **Implications**: 基盤スタックの変更を最小限(`invokeMode` と環境変数の2点)にし、デプロイ後の疎通確認(既存のスモークテスト)で全ルートの回帰を確認する。応答はストリーミングで返し、フォーマットは1行1イベントの JSON(NDJSON)にする

### 利用制限の保持先
- **Context**: Lambda は複数インスタンスで動くため、ユーザー単位の頻度制限と全体のコスト上限を、インスタンスをまたいで数える必要がある
- **Findings**: 既存の通知・フィードは DynamoDB を使い、Web ロールには条件付きの最小権限を付与するパターンがある。DynamoDB の `TransactWriteItems`(Update の条件付き加算)で、ユーザー(時間・日)と全体(日)の3カウンターを原子的に消費できる。TTL で自動削除できる
- **Implications**: 専用の `chat` テーブルを新しいスタックに作る。会話内容は一切保存せず、カウンターだけを置く

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A. 既存の Web Lambda に機能モジュールを追加(採用) | `chatbot` モジュールを `composeApp` に登録し、同じ関数で応答する | 既存の認証ゲート・サービスレジストリ・ローカル実行をそのまま使える。構成要素が増えない | 基盤の呼び出しモード変更が全ルートに及ぶ | steering の feature-first 構成に沿う |
| B. チャット専用の Lambda を別に作る | ストリーミング専用の関数と CloudFront の別ビヘイビア | 既存関数のモードを変えずに済む | 認証ゲートの共有、ローカル実行、デプロイ、CloudFront の設定が増える | 過剰。回帰の恐れがモード変更だけなので不採用 |
| C. 非ストリーミング(一括返却) | BUFFERED のまま Converse で一括取得 | 基盤変更なし | 要件 1.4 を満たせない。待ち時間が長く見える | 不採用 |

## Design Decisions

### Decision: 根拠データは info-feed の表示と同じ選別を再利用する
- **Context**: 要件 2.1〜2.3(根拠は保持しているメタデータだけ)
- **Alternatives Considered**:
  1. チャット側で DynamoDB の項目を独自に選別する — 選別規則が二重化する
  2. info-feed の `buildViewModel`(画面と同じ件数・順序・当月以降の選別)を公開 API として再利用する
- **Selected Approach**: `feed/index.ts` から `buildViewModel` と `FeedViewModel` を再エクスポートし、チャットは画面に表示されるものと同じ項目を根拠にする
- **Rationale**: 「画面に表示されているものが根拠」という説明が成り立ち、選別規則が一箇所に保たれる。本文・画像の型フィールドが `FeedItem` に無いことが、要件 2.3 を型で保証する
- **Trade-offs**: info-feed の公開 API に追加が入る(追加のみで既存の呼び出しは変わらない)
- **Follow-up**: info-feed の `FeedItem` に本文系の属性が追加される場合は、本仕様の再検証を要する(Revalidation Triggers)

### Decision: 出典リンクはモデルの URL ではなく、サーバーで検証した項目 ID から作る
- **Context**: 要件 2.4(元ページへのリンク併記)。モデルが URL を誤る・偽造するリスク
- **Selected Approach**: 根拠の各項目に `N1`, `N2` … の ID を振り、モデルには ID で引用させる。サーバーは回答全文から `[N数字]` を集め、対応する項目のうち `isOfficialDetailUrl` を満たすものだけを出典として `done` イベントで返す。クライアントは回答本文の URL をリンク化しない
- **Rationale**: 公式の詳細ページ以外へのリンクを出せない。モデルが ID を書き忘れた場合は出典なしになるが、公式の一覧(NEWS・SCHEDULE)への固定リンクを常に併記して補う
- **Follow-up**: 評価シナリオで、引用の付与率を確認する

### Decision: 利用上限はリクエスト数で数え、最悪ケースの上限で費用を押さえる
- **Context**: 要件 5.2(全体のコスト上限)
- **Selected Approach**: 全体は「1日あたりのリクエスト数」の上限とし、1リクエストの入力(質問・履歴・根拠件数)と出力(`maxTokens`)に固定の上限を設ける。費用の最大値 = 全体上限 × 1リクエストの最悪費用。トークン実績はログに残し、運営者が単価で確認する
- **Rationale**: トークン課金の事前予約は、見積もりと実績のずれで複雑になる。リクエスト数の原子的な加算は単純で、上限を確実に守れる
- **Follow-up**: モデルの単価が確定した時点で、既定値(1日 300 件)の最悪費用を文書に残す

### Decision: 設定は SSM の運営者パラメータ(既定は無効)とし、短時間だけキャッシュする
- **Selected Approach**: `chat/enabled`(`true` のときだけ有効。無い・読めない場合は無効)と `chat/limits`(上限値の JSON。無い場合は既定値)を、Web が 60 秒キャッシュして読む。モデル ID とガードレール ID は CDK が `chat/runtime` に書く(運営者は変更しない)
- **Rationale**: 既存の `feed/` `notification/` と同じ運用(運営者パラメータ、既定は無効)に揃う。変更は再デプロイなしで 1 分以内に反映される

## Risks & Mitigations
- 基盤の `RESPONSE_STREAM` 化が既存ルートに影響する — 既存のスモークテストで全ルートを確認し、問題があれば呼び出しモードの変更だけを戻せるよう、変更を基盤の2行に限定する
- ガードレールの `sync` モードで、先頭のチャンクが出るまでの遅延が増える — 回答の長さの上限を小さくし、体感を評価シナリオで確認する
- クライアントが履歴を送るため、偽の履歴(偽の assistant 発言)で方針の迂回を試みられる — ユーザー自身の画面にしか影響せず、ツール実行や他ユーザーのデータ参照が無い。出力側のガードレール(sync)、システムプロンプトでの防御、長さ・頻度の制限で影響を限定する
- Standard tier のガードレールで、質問・回答が APAC 圏内(日本以外を含む)で評価される — 公開前確認(要件 7.1)とプライバシーポリシーに明記する
- 日本語で単語フィルター・グラウンディングチェックが使えない — システムプロンプトと「根拠にある項目だけ」の設計、拒否トピック、評価シナリオで補う

## References
- [Regional availability by models - Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/models-region-compatibility.html)
- [Introducing Amazon Bedrock cross-Region inference for Claude Sonnet 4.5 and Haiku 4.5 in Japan and Australia](https://aws.amazon.com/blogs/machine-learning/introducing-amazon-bedrock-cross-region-inference-for-claude-sonnet-4-5-and-haiku-4-5-in-japan-and-australia/)
- [Languages supported by Amazon Bedrock Guardrails](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-supported-languages.html)
- [Safeguard tiers for guardrails policies](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-tiers.html)
- [Include a guardrail with the Converse API](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-use-converse-api.html)
- [GuardrailStreamConfiguration](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_GuardrailStreamConfiguration.html)
- [Amazon Bedrock Pricing](https://aws.amazon.com/bedrock/pricing/)
- [AWS Lambda Web Adapter: Response Streaming](https://aws.github.io/aws-lambda-web-adapter/configuration/response-streaming.html)
- [Using response streaming with AWS Lambda Web Adapter](https://aws.amazon.com/blogs/compute/using-response-streaming-with-aws-lambda-web-adapter-to-optimize-performance/)
- 既存設計: `.kiro/specs/info-feed/design.md`、`.kiro/specs/new-post-notification/design.md`(権限の付け方、サービス登録、クライアントスクリプトの方式)

## 実装後の知見(2026-12-30、dev での確認)

- **ガードレールの宛先リージョン**: 東京発の `apac.guardrail.v1:0` は、ap-northeast-1・ap-northeast-2・ap-northeast-3・ap-south-1・ap-southeast-1・ap-southeast-2 の 6 リージョンに振り分ける。`ApplyGuardrail` の権限は、ガードレール本体に加えて、この 6 リージョンそれぞれのプロファイル ARN に必要(2 つの ARN だけでは AccessDenied になる)
- **トピック判定の誤介入**: Standard 階層の拒否トピックは、短い質問や英語・敬語の質問、「お知らせは?」のような普通の質問まで誤ってブロックした(結果も毎回揺れる)。「範囲外」「私生活」は外してプロンプトに任せ、「噂・憶測」は噂を前提にした質問に絞った。PII の `NAME` は、実在の人名(大場花菜さん)に反応するため外した
- **実行時パラメータの保持**: `chat/runtime` は実行環境ごとに最初の読み取りを保持するので、モデルやガードレールのバージョンを変えたあとは実行環境の入れ替えが要る
- **根拠の種別**: 根拠の各行に種別(NEWS / SCHEDULE)がなく、予定の質問で「提供できない」と答えていた。行の形式を `[識別子] 日付 | 種別 | カテゴリ | タイトル | URL` にして、予定は SCHEDULE の項目で答える旨をプロンプトに足し、解消した。あわせて、引用は使った項目だけを説明の直後に書く規則にした(識別子だけを並べた行が出ることがあったため)
