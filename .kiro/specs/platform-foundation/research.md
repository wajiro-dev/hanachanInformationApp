# 調査ログと設計判断

---
**目的**: 設計に影響した調査結果と判断の根拠を記録する。
---

## Summary
- **Feature**: `platform-foundation`
- **Discovery Scope**: New Feature(グリーンフィールド。外部依存は AWS、Lambda Web Adapter、CDK、主要ライブラリ)
- **Key Findings**:
  - 同一のコンテナイメージを Lambda とローカル Docker の両方で動かす用途には、Lambda Web Adapter 1.1.0 が現行で、非 AWS ベースイメージも使える
  - Lambda Web Functions(Node.js 専用のネイティブ HTTP 実行)が登場したが、コンテナイメージは対象外で、今回の要件(コンテナ)には Lambda Web Adapter を使う
  - CloudFront から Lambda 関数 URL へ OAC(AWS_IAM 認証)でつなぐと、POST/PUT は本文の SHA256 を `x-amz-content-sha256` ヘッダーに付ける必要がある
  - TypeScript 7.0 は `typescript-eslint` 8.74 が未対応(peer は `<6.1.0`)。TypeScript は 6.0.3 に固定する
  - vitest 5.1 は Node `^22.12 || ^24 || >=26` が必要。開発機の Node 23.6 は範囲外

## Research Log

### Lambda 上でのコンテナ実行方式
- **Context**: ローカルと AWS で同一イメージを動かす要件(2.2)
- **Sources Consulted**: aws/aws-lambda-web-adapter の README とリリース、AWS Lambda ドキュメント(Node.js コンテナイメージ)
- **Findings**:
  - Web Adapter は `COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter` の1行で組み込める。マルチアーキテクチャ対応
  - 非 AWS ベースイメージで使える(ランタイムインターフェースクライアントは Adapter に同梱)
  - `AWS_LWA_PORT`(既定 8080)、`AWS_LWA_READINESS_CHECK_PATH` で起動確認の経路を指定できる
  - Lambda 以外(ローカル、EC2、Fargate)では拡張機能が呼ばれないだけで、同じイメージがそのまま HTTP サーバーとして動く
  - AWS の Node.js ベースイメージは Node 24(2028-04 まで)と 22(2027-05 まで)が提供されている
- **Implications**: ベースイメージは `public.ecr.aws/docker/library/node:24-slim`(Docker Hub のレート制限を避ける)。Adapter は 1.1.0 に固定する

### Lambda Web Functions との比較
- **Context**: Node.js の新しい実行方式が 2026-10 に発表された
- **Findings**: ネイティブ HTTP ストリーミングや同時リクエスト処理を備えるが、現時点では Node.js ランタイム専用。コンテナイメージでは Web Adapter を使い続けるよう公式が案内している
- **Implications**: ユーザー要件「コンテナで動く」を優先し採用しない。将来、コンテナ対応や要件変化があれば再検討する(Revalidation Trigger)

### CloudFront から Lambda 関数 URL への接続
- **Context**: 関数 URL を CloudFront 経由のみで公開したい(4.1〜4.3、3.6)
- **Sources Consulted**: CloudFront 開発者ガイド(関数 URL への OAC)、CDK `FunctionUrlOrigin.withOriginAccessControl`、第三者の更新記事
- **Findings**:
  - OAC を使うには関数 URL の AuthType を `AWS_IAM` にする。CDK は `FunctionUrlOrigin.withOriginAccessControl(fnUrl)` を提供する(v2.234 以降)
  - `PUT`/`POST` では、クライアントが本文の SHA256 を計算して `x-amz-content-sha256` に入れる必要がある(Lambda は署名なしペイロードを扱わない)
  - 関数のリソースポリシーに `lambda:InvokeFunctionUrl` と `lambda:InvokeFunction` の両方が必要。CDK が前者しか追加しない場合がある、との報告がある
  - 認証なしの関数 URL(NONE)に比べ、IAM 認証は未認証のリクエストが Lambda 起動前に拒否され、課金やコストの攻撃面が小さい
- **Implications**: 基盤は AuthType `AWS_IAM` + OAC を採用する。基盤は GET のみなので影響しないが、後続仕様の POST/PUT は fetch でハッシュを付ける設計が必要になる。実環境で GET と POST を確認するタスクを設ける。リソースポリシーは、必要なら CDK で明示的に追加する

### ライブラリとツールのバージョン(2026-11-29 時点)
- **Sources Consulted**: npm レジストリ
- **Findings**:

| 項目 | 採用 | 備考 |
|------|------|------|
| Node.js | 24(LTS) | Lambda ベースイメージ、vitest 5、ESLint 10 の要件を満たす |
| TypeScript | 6.0.3 | 7.0.x は typescript-eslint 未対応のため見送り |
| Hono | 4.13.x | engines node>=16.9 |
| @hono/node-server | 2.1.x | node>=20、Hono 4 に対応 |
| zod | 4.6.x | 環境変数の検証 |
| pino | 10.4.x | JSON ログと redact |
| @aws-sdk/client-ssm | 3.1179.x | SSM パラメータ取得 |
| aws-cdk-lib / aws-cdk | 2.278.x / 2.1149.x | IaC |
| vitest | 5.1.x | Node 22.12 / 24 以上 |
| ESLint / typescript-eslint | 10.16.x / 8.74.x | Flat config |
| Prettier | 3.10.x | |

- **Implications**: `.nvmrc` と `engines` で Node 24 を明示する。依存の追加は公開から7日以上経過したバージョンを選ぶ。TypeScript 7 対応が `typescript-eslint` に入ったら更新を検討する

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| 単一 Hono アプリ + Lambda Web Adapter | HTTP サーバーをそのままコンテナ化 | ローカルと AWS が同一、フレームワーク標準のテスト | コールドスタート(数百 ms〜1 秒程度) | 採用 |
| Hono + hono/aws-lambda アダプター | Lambda イベントを変換 | イメージが小さくなる | ローカルと AWS で入口が異なる。要件 2.2 に反する | 不採用 |
| Lambda Web Functions | ネイティブ HTTP | ストリーミング、同時処理 | コンテナ非対応 | 不採用(再検討の余地あり) |
| ECS Fargate + ALB | 常時稼働コンテナ | 運用が定番 | ALB の固定費。要件 6.3 に反する | 不採用 |

## Design Decisions

### Decision: 接続先の切り替えはサービス定義の登録で実現する
- **Context**: 要件 8(ローカル代替と AWS の切り替え、拡張点)
- **Alternatives Considered**:
  1. 各機能が環境変数を直接読み、自前で分岐する
  2. サービスごとに `local` と `aws` の生成関数を持つ定義を登録し、基盤が選択する
- **Selected Approach**: 2。基盤は `ServiceDefinition<T>` と、接続モードに応じて生成する `ServiceRegistry` を提供する。基盤自身も `SecretProvider` をこの仕組みで提供し、動作例とする
- **Rationale**: 切り替えの規則(本番でのローカル禁止、設定不足時の中止、モードのログ)を1か所に置ける。後続4仕様が同じ形で追加できる
- **Trade-offs**: 抽象が1つ増えるが、要件 8.7 が求めており、実装は小さい(約50行)
- **Follow-up**: 後続仕様の設計時に、定義の形が足りるか確認する

### Decision: 秘密情報は SSM Parameter Store(SecureString)から実行時に取得する
- **Context**: 要件 5.2、6.3、6.4(低コスト)
- **Alternatives Considered**: Secrets Manager(1 シークレットあたり月額約 0.4 ドル)、Lambda 環境変数に平文
- **Selected Approach**: SSM の標準パラメータ(SecureString)を、プレフィックス配下だけに許可した IAM で取得する
- **Rationale**: 標準パラメータは追加料金がなく、簡易アプリの費用目標に合う。環境変数への平文は禁止(5.2)
- **Trade-offs**: 自動ローテーションは使えない。必要になれば Secrets Manager に切り替える(インターフェースは変えない)

### Decision: 関数 URL は AWS_IAM + OAC で保護する
- 上記の調査結果を参照。基盤は GET のみで影響なし。後続仕様への制約を Revalidation Trigger に記録する

### Decision: 依存関係は npm workspaces、Dockerfile はリポジトリルートをコンテキストにする
- **Selected Approach**: ルートに workspaces(`app`、`infra`)、`app/Dockerfile` を `-f` で指定して、ルートを build context にする。`npm ci -w app` で app の依存だけをイメージに入れる
- **Rationale**: 型検査、静的検査、テストの設定をルートで共有でき、イメージには CDK の依存が入らない

### 統合の観点(Generalization / Build vs Adopt / Simplification)
- **Generalization**: 「環境ごとに差し替える外部サービス」は、秘密情報、DB、メール、AI のすべてが同じ問題。サービス定義の登録で一般化し、実装は秘密情報プロバイダーだけにとどめる
- **Build vs Adopt**: ログは pino、検証は zod、HTTP は Hono、テストは vitest を採用。自作は切り替えの仕組みと設定読み込みのみ
- **Simplification**: DI コンテナや複数環境のスタック分割は作らない。Stage ごとのスタックは1つ(関数、関数 URL、CloudFront、ログ、IAM)にまとめる

## Risks & Mitigations
- POST/PUT のハッシュ要件が後続仕様で見落とされる — Revalidation Trigger に記載し、基盤のタスクに GET/POST の実環境確認を含める
- CDK が関数のリソースポリシーを不足させる可能性 — デプロイ後の疎通確認で検出し、必要なら明示的に権限を追加する
- 開発機の Node が 24 でない — `.nvmrc`、`engines`、README で明示し、起動時のチェックは行わない
- コールドスタートが要件 4.4 を超える — Adapter の起動確認と軽量イメージで抑え、実測で確認する。超える場合はメモリ増またはプロビジョニング以外の対策を検討する
- ベースイメージや Adapter の更新 — バージョンを固定し、更新は意図して行う
- TypeScript 7 への移行が遅れる — typescript-eslint の対応状況を確認して更新する

## References
- [aws/aws-lambda-web-adapter](https://github.com/aws/aws-lambda-web-adapter) — Docker イメージでの使い方、リリース 1.1.0
- [Restrict access to an AWS Lambda function URL origin](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html) — OAC と POST/PUT のハッシュ要件
- [FunctionUrlOrigin(AWS CDK)](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront_origins.FunctionUrlOrigin.html) — `withOriginAccessControl`
- [Node.js コンテナイメージ(AWS Lambda)](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-image.html) — ベースイメージと廃止時期
