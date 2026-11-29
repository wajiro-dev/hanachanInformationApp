# 設計書: platform-foundation

## Overview
後続の機能(認証、情報一覧、新着通知、AI チャット)を載せる共通の実行基盤を提供する。TypeScript の Web アプリを1つのコンテナイメージにまとめ、ローカルの Docker と AWS(Lambda コンテナ + CloudFront)で同じイメージを動かす。

**Purpose**: 開発者が AWS なしで動作確認でき、同じ成果物を CDK で AWS に HTTPS で公開できる土台を届ける。
**Users**: 後続4仕様を実装する開発者と、サイトを運用する管理者。
**Impact**: 空のリポジトリに、アプリ、インフラ定義、開発手順を新規に作る。

### Goals
- 最小の画面とヘルスチェックを返す Web アプリを、ローカルと AWS で同一イメージから動かす
- 接続先(ローカル代替 / AWS)を設定だけで切り替える仕組みと、後続機能の拡張点を提供する
- CDK で再現可能にデプロイでき、HTTPS のみで公開され、アクセスがなければ固定費が発生しない
- 型検査、静的検査、テスト、README を整備する

### Non-Goals
- 認証、情報一覧、通知、AI チャットなどの業務機能
- 独自ドメインと証明書(公開直前に Route 53 で別途対応)
- 本番運用の監視体制(アラーム、ダッシュボード)
- 各外部サービス(DB、メール、AI 等)のローカル代替の具体(各後続仕様が用意する)

## Boundary Commitments

### This Spec Owns
- アプリの起動、設定の読み込みと検証、ルーティングの土台、共通ミドルウェア(リクエストログ、エラー応答)
- 接続モード(ローカル / AWS)の選択規則と、サービス定義を登録して解決する仕組み
- 秘密情報プロバイダー(ローカルは環境変数、AWS は SSM)
- Docker イメージ、docker compose、CDK スタック(関数、関数 URL、CloudFront、ログ、IAM)
- 開発ツールチェーン(型検査、静的検査、テスト)、README、環境変数の文書
- 基盤の疎通確認用のスモークテスト

### Out of Boundary
- Cognito、DynamoDB、SES、Bedrock の利用と、それらのローカル代替の実装
- 画面の見た目(最小のトップページを除く)と業務ロジック
- 独自ドメイン、WAF、アラーム

### Allowed Dependencies
- AWS アカウントと CDK のブートストラップ済み環境
- 外部ライブラリ: Hono、@hono/node-server、zod、pino、@aws-sdk/client-ssm(app)、aws-cdk-lib(infra)
- 依存の向きは「types / config → logging → services → http → entry」の一方向。上位層から下位層へ依存しない

### Revalidation Triggers
次の変更は、後続の仕様(auth-cognito、info-feed、new-post-notification、ai-chatbot)の再確認を要する。
- `ServiceDefinition`、`FeatureModule`、`AppConfig` の形の変更
- 環境変数名または接続モードの規則の変更
- 関数 URL の認証方式、または CloudFront の経路の変更。特に POST/PUT は `x-amz-content-sha256` が必要になる点
- 関数 URL の呼び出しモード(後続のチャットで応答ストリーミングが必要になる場合の切り替え)
- Node.js のバージョン、ベースイメージ、Lambda Web Adapter のバージョン
- Docker イメージの構成(ビルドコンテキスト、起動コマンド、ポート)

## Architecture

### Architecture Pattern & Boundary Map
```mermaid
graph TB
    Browser --> CloudFront
    CloudFront --> FunctionUrl
    FunctionUrl --> LambdaContainer
    subgraph Container
        Adapter[Lambda Web Adapter]
        Server[Hono server]
        Adapter --> Server
    end
    LambdaContainer --> Adapter
    Server --> Registry[Service registry]
    Registry --> LocalImpl[Local implementation]
    Registry --> AwsImpl[AWS implementation]
    AwsImpl --> Ssm[SSM Parameter Store]
    Server --> Logs[CloudWatch Logs]
    DevBrowser[Developer browser] --> LocalDocker[Docker same image]
```

### AWS 構成図(基盤のリソースと、後続仕様が加わる位置)
```mermaid
graph TB
    User[User browser]
    Dev[Developer machine]

    subgraph AWS[AWS account - one stack per stage]
        subgraph Edge[Edge]
            CF[CloudFront distribution]
            OAC[Origin access control]
        end
        subgraph Compute[Compute]
            FURL[Lambda function URL - AWS_IAM]
            FN[Lambda function - container image]
            ECR[CDK asset repository - image]
        end
        subgraph Config[Config and logs]
            SSM[SSM Parameter Store - SecureString]
            CWL[CloudWatch Logs]
            IAMR[Execution role - least privilege]
        end
        subgraph Later[Added by later specs]
            Cognito[Cognito - auth-cognito]
            DDB[DynamoDB - info-feed and notification]
            SES[SES - new-post-notification]
            Bedrock[Bedrock - ai-chatbot]
        end
    end

    User -->|HTTPS| CF
    CF --> OAC
    OAC -->|SigV4 signed| FURL
    FURL --> FN
    ECR -.->|image pulled| FN
    FN -->|read parameters| SSM
    FN -->|stdout logs| CWL
    IAMR -.->|assumed by| FN
    FN -.->|later| Cognito
    FN -.->|later| DDB
    FN -.->|later| SES
    FN -.->|later| Bedrock
    Dev -->|cdk deploy| ECR
    Dev -->|cdk deploy| CF
    Dev -->|docker compose up| LocalContainer[Same image on local Docker]
```

**この基盤が作るリソース**

| リソース | 役割 | 常時課金 |
|----------|------|----------|
| CloudFront ディストリビューション + OAC | HTTPS の入口。HTTP は HTTPS へリダイレクトし、関数 URL へ署名付きでつなぐ | なし(従量) |
| Lambda 関数 URL(AWS_IAM) | CloudFront 以外からの直接アクセスを拒否する関数の入口 | なし |
| Lambda 関数(コンテナイメージ) | Hono アプリと Lambda Web Adapter を実行する | なし(従量) |
| CDK のアセットリポジトリ(ECR) | ビルドしたイメージの置き場。CDK のブートストラップで用意される | 保管量に応じた少額 |
| CloudWatch Logs のロググループ | アプリのログ(保持 30 日) | 保管量に応じた少額 |
| IAM 実行ロール | ログ出力と、SSM の指定プレフィックスの読み取りだけを許可する | なし |
| SSM Parameter Store(SecureString) | 秘密情報の保管。値の登録は運用者が行う | なし(標準パラメータ) |

点線の「Later」は、後続仕様が追加する予定のサービスで、この基盤では作らない。基盤はそれらを載せるための入口(`ServiceDefinition`)だけを提供する。

AWS アイコン付きの構成図は `docs/architecture/platform-foundation.drawio` にある(draw.io / diagrams.net で開ける)。

**Architecture Integration**:
- Selected pattern: 単一の Hono アプリ + Lambda Web Adapter。外部サービスはサービス定義で包み、ローカル代替と AWS を切り替える
- Domain/feature boundaries: 基盤は共通部分だけを持つ。後続機能は `FeatureModule` として経路を追加し、サービスは `ServiceDefinition` で登録する
- Existing patterns preserved: steering の feature-first、`/app` と `/infra` の分離、TypeScript strict、外部サービスは薄いアダプタ層で包む
- New components rationale: 設定読み込み、サービス登録、アプリ組み立ての3つが基盤の核。DI コンテナなどは作らない
- Steering compliance: Lambda コンテナ、CDK、低コスト、秘密情報をリポジトリに置かない

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend / CLI | HTML をサーバーで返す(最小) | トップページ | 画面の本格実装は後続 |
| Backend / Services | Node.js 24、TypeScript 6.0.3、Hono 4.13、@hono/node-server 2.1、zod 4.6、pino 10.4 | HTTP、設定検証、ログ | TS 7 は typescript-eslint 未対応のため見送り |
| Data / Storage | SSM Parameter Store(SecureString) | 秘密情報の保管 | 標準パラメータ、追加料金なし |
| Messaging / Events | なし | - | 後続で追加 |
| Infrastructure / Runtime | Docker、Lambda Web Adapter 1.1.0、Lambda コンテナ(x86_64)、CloudFront、aws-cdk-lib 2.278 | 実行とデプロイ | OAC + AWS_IAM の関数 URL |
| Tooling | vitest 5.1、ESLint 10.16、typescript-eslint 8.74、Prettier 3.10、npm workspaces | 品質確認 | Node 24 が必要(`.nvmrc`) |

詳細な調査と代替案は `research.md` を参照。

## File Structure Plan

### Directory Structure
```
.
├── package.json                  # workspaces(app, infra)とルートのスクリプト(check, test, lint, typecheck)
├── .nvmrc                        # Node 24
├── tsconfig.base.json            # 共通の strict 設定
├── eslint.config.js              # ESLint の flat config
├── .prettierrc.json
├── .dockerignore                 # .env、infra、.kiro、node_modules などをイメージから除外
├── .env.example                  # ローカル用の環境変数の見本(秘密情報を含まない)
├── docker-compose.yml            # ローカル起動(接続モードはローカル代替)
├── README.md                     # 開発、テスト、デプロイ、環境変数、費用の目安
├── app/
│   ├── Dockerfile                # マルチステージ。Adapter を組み込む。ビルドコンテキストはルート
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── server.ts             # エントリ。設定読み込み、起動、失敗時は終了コード 1
│       ├── app.ts                # createApp: ミドルウェア、基盤の経路、FeatureModule の登録
│       ├── config/
│       │   ├── schema.ts         # zod スキーマと AppConfig 型、設定エラー型
│       │   └── load-config.ts    # loadConfig: 環境変数から AppConfig を作る(Result を返す)
│       ├── logging/
│       │   └── logger.ts         # pino の生成(redact、モードの付与)
│       ├── services/
│       │   ├── registry.ts       # ServiceDefinition、ServiceRegistry、モードに応じた解決
│       │   └── secrets.ts        # SecretProvider の定義(ローカル: 環境変数 / AWS: SSM)
│       ├── http/
│       │   ├── request-log.ts    # リクエストログのミドルウェア
│       │   ├── error-handler.ts  # onError と notFound
│       │   ├── routes.ts         # トップページとヘルスチェック
│       │   └── feature-module.ts # FeatureModule の型(後続機能の拡張点)
│       └── views/
│           └── top-page.ts       # トップページの HTML 生成
├── app/test/                     # app/src と同じ構成の単体・結合テスト
├── infra/
│   ├── package.json
│   ├── tsconfig.json
│   ├── cdk.json
│   ├── bin/
│   │   └── infra.ts              # CDK アプリ。stage をコンテキストから受け取る
│   ├── lib/
│   │   ├── foundation-stack.ts   # 関数、関数 URL、CloudFront、ログ、IAM、出力
│   │   └── stage.ts              # stage の型と、スタック名、リソース名、削除ポリシーの規則
│   └── test/
│       └── foundation-stack.test.ts  # CDK の assertions によるテンプレート検証
└── scripts/
    ├── docker-smoke.sh           # ビルドしたイメージを起動して疎通を確認する
    └── deploy-smoke.sh           # デプロイ済み URL の HTTPS、リダイレクト、POST を確認する
```

### Modified Files
- `.gitignore` — 新規作成する。`.env`、`node_modules`、`dist`、`cdk.out` を除外する
- `.kiro/steering/tech.md` — TypeScript 6.0 固定の理由と、Lambda Web Functions を採用しなかった理由を追記する

> 後続仕様は `app/src/<feature>/` を追加し、`FeatureModule` を `app.ts` の呼び出し側(`server.ts`)に登録する。基盤のファイルへの変更は登録の1行だけを想定する。

## System Flows

### 起動時の設定検証とモード選択
```mermaid
flowchart TD
    Start[Process start] --> Load[loadConfig]
    Load --> Valid{Required values present}
    Valid -- No --> Fail1[Print missing names and exit 1]
    Valid -- Yes --> ProdLocal{Stage prod and mode local}
    ProdLocal -- Yes --> Fail2[Print error and exit 1]
    ProdLocal -- No --> AwsCheck{Mode aws and AWS values present}
    AwsCheck -- No --> Fail1
    AwsCheck -- Yes --> Log[Log startup with mode]
    Log --> Listen[Listen on PORT]
```

設定の不足と本番でのローカル代替は、どちらも `loadConfig` が一括で検出し、起動前に終了する。サービス定義は初回の `resolve` で生成する(起動時に AWS へ接続しない)。

### リクエスト処理
```mermaid
sequenceDiagram
    participant C as Client
    participant CF as CloudFront
    participant L as Lambda container
    participant A as Hono app
    C->>CF: HTTPS request
    CF->>L: Signed request via OAC
    L->>A: HTTP request via Adapter
    A->>A: Request log middleware
    A-->>L: Response
    L-->>CF: Response
    CF-->>C: Response
```

HTTP でのアクセスは CloudFront が HTTPS へリダイレクトする。アプリは経路ごとのエラーを `onError` と `notFound` で統一して返す。

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | トップページを返す | Routes、TopPageView | `GET /` | リクエスト処理 |
| 1.2 | ヘルスチェック | Routes | `GET /healthz` | リクエスト処理 |
| 1.3 | 未検出の応答 | ErrorHandler | `notFound` | リクエスト処理 |
| 1.4 | 内部情報なしの 500 とログ | ErrorHandler、Logger | `onError` | リクエスト処理 |
| 1.5 | 後続の経路追加の拡張点 | AppFactory、FeatureModule | `createApp`、`FeatureModule` | - |
| 2.1 | ローカル起動の手順 | docker-compose、README | `docker compose up` | - |
| 2.2 | 同一イメージ | Dockerfile、FoundationStack | イメージ | - |
| 2.3 | 必須設定の不足で終了 | ConfigLoader、Server | `loadConfig` | 起動時の設定検証 |
| 2.4 | ローカル代替で外部接続なし | ServiceRegistry、SecretProvider | `ServiceDefinition.createLocal` | 起動時の設定検証 |
| 2.5 | 秘密情報をイメージに入れない | .dockerignore、Dockerfile | - | - |
| 3.1 | デプロイと URL の出力 | FoundationStack | `CfnOutput SiteUrl` | - |
| 3.2 | 再実行で差分のみ反映 | FoundationStack | CloudFormation | - |
| 3.3 | 環境の削除 | FoundationStack、StageRules | `cdk destroy` | - |
| 3.4 | 失敗時に中間状態を残さない | FoundationStack | CloudFormation のロールバック | - |
| 3.5 | 環境名で分離 | StageRules、FoundationStack | `-c stage` | - |
| 3.6 | 最小権限 | FoundationStack | IAM ポリシー | - |
| 4.1 | HTTPS でトップページ | FoundationStack | CloudFront | リクエスト処理 |
| 4.2 | HTTP から HTTPS へリダイレクト | FoundationStack | `REDIRECT_TO_HTTPS` | - |
| 4.3 | HTTPS のみで公開 | FoundationStack | OAC + AWS_IAM の関数 URL | - |
| 4.4 | 通常時は数秒以内に応答 | Dockerfile、FoundationStack | Adapter の起動確認、メモリ設定 | - |
| 4.5 | コールドスタートでも失われない | FoundationStack | Adapter の起動確認、関数のタイムアウト | - |
| 5.1 | 環境ごとの設定を外部から与える | ConfigLoader | 環境変数 | 起動時の設定検証 |
| 5.2 | 秘密情報を実行時に取得 | SecretProvider | `SecretProvider.getSecret` | - |
| 5.3 | 秘密情報をログに出さない | Logger | pino の redact | - |
| 5.4 | 設定項目の文書 | README、.env.example | - | - |
| 6.1 | リクエストログ | RequestLog | ログのスキーマ | リクエスト処理 |
| 6.2 | エラーをログから特定 | ErrorHandler、Logger | ログのスキーマ | - |
| 6.3 | 常時課金リソースを作らない | FoundationStack | リソースの構成 | - |
| 6.4 | 費用の目安の文書 | README | - | - |
| 7.1 | 自動テスト | テスト一式 | `npm test` | - |
| 7.2 | 静的検査と型検査 | ツールチェーン | `npm run lint`、`npm run typecheck` | - |
| 7.3 | 失敗箇所の識別 | vitest、ESLint、tsc | 標準出力 | - |
| 7.4 | README | README | - | - |
| 8.1 | ローカル代替で動作 | ServiceRegistry | `createLocal` | 起動時の設定検証 |
| 8.2 | AWS に接続して動作 | ServiceRegistry | `createAws` | 起動時の設定検証 |
| 8.3 | 設定で切り替え | ConfigLoader、ServiceRegistry | `CONNECTION_MODE` | 起動時の設定検証 |
| 8.4 | モードをログで確認 | Logger、Server | 起動ログとリクエストログの `mode` | - |
| 8.5 | AWS 設定の不足で終了 | ConfigLoader | `loadConfig` | 起動時の設定検証 |
| 8.6 | 本番でのローカル代替を禁止 | ConfigLoader | `loadConfig` | 起動時の設定検証 |
| 8.7 | サービスごとの登録の拡張点 | ServiceRegistry | `ServiceDefinition` | - |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| ConfigLoader | config | 環境変数を検証して `AppConfig` を作る | 2.3, 5.1, 8.3, 8.5, 8.6 | zod (P0) | Service |
| Logger | logging | 構造化ログと秘密情報の伏せ字 | 1.4, 5.3, 6.2, 8.4 | pino (P0) | Service |
| ServiceRegistry | services | サービス定義をモードに応じて解決する | 2.4, 8.1, 8.2, 8.3, 8.7 | ConfigLoader (P0) | Service |
| SecretProvider | services | 秘密情報を取得する | 2.4, 5.2 | ServiceRegistry (P0)、@aws-sdk/client-ssm (P1) | Service |
| AppFactory | http | ミドルウェアと経路を組み立てる | 1.5 | Hono (P0)、Logger (P0) | Service |
| RequestLog | http | リクエストごとのログ | 6.1 | Logger (P0) | State |
| ErrorHandler | http | 未検出とエラーの統一応答 | 1.3, 1.4, 6.2 | Logger (P0) | API |
| Routes / TopPageView | http | トップページとヘルスチェック | 1.1, 1.2 | AppFactory (P0) | API |
| FeatureModule | http | 後続機能の登録の型 | 1.5, 8.7 | - | Service |
| Server | entry | 起動、終了処理 | 2.3, 8.4 | すべて (P0) | - |
| Dockerfile / compose | container | 同一イメージ、ローカル起動 | 2.1, 2.2, 2.5, 4.4 | Lambda Web Adapter (P0) | - |
| FoundationStack | infra | AWS リソース一式 | 3.1〜3.6, 4.1〜4.5, 6.3 | aws-cdk-lib (P0) | - |
| StageRules | infra | 環境名からの命名と削除ポリシー | 3.3, 3.5 | - | - |

### config

#### ConfigLoader

| Field | Detail |
|-------|--------|
| Intent | 環境変数を検証し、型付きの設定を返す |
| Requirements | 2.3, 5.1, 8.3, 8.5, 8.6 |

**Responsibilities & Constraints**
- 必須値の不足を、1回の呼び出しで全件まとめて報告する(不足している設定名をすべて出す)
- `stage` が `prod` で `connectionMode` が `local` の場合はエラーにする
- 値の読み取りはここだけで行い、他の層は `AppConfig` だけを受け取る

**Contracts**: Service [x]

##### Service Interface
```typescript
type Stage = 'dev' | 'prod';
type ConnectionMode = 'local' | 'aws';

interface AwsSettings {
  readonly region: string;
  readonly secretsPrefix: string;
}

interface AppConfig {
  readonly stage: Stage;
  readonly connectionMode: ConnectionMode;
  readonly port: number;
  readonly logLevel: 'debug' | 'info' | 'warn' | 'error';
  readonly aws: AwsSettings | undefined;
}

interface ConfigError {
  readonly kind: 'missing' | 'invalid' | 'forbidden';
  readonly name: string;
  readonly message: string;
}

type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

function loadConfig(env: Readonly<Record<string, string | undefined>>): Result<AppConfig, readonly ConfigError[]>;
```
- Preconditions: なし(未設定の `env` も受け付ける)
- Postconditions: `ok: true` のとき、`connectionMode` が `aws` なら `aws` は必ず定義される。`ok: false` のときは全エラーを返す
- Invariants: `stage = prod` かつ `connectionMode = local` の `AppConfig` は生成されない

**環境変数**

| 名前 | 必須 | 既定 | 説明 |
|------|------|------|------|
| `APP_STAGE` | 必須 | なし | `dev` または `prod` |
| `CONNECTION_MODE` | 必須 | なし | `local` または `aws` |
| `PORT` | 任意 | `8080` | 待ち受けポート(Lambda Web Adapter の既定に合わせる) |
| `LOG_LEVEL` | 任意 | `info` | ログレベル |
| `AWS_REGION` | `aws` のとき必須 | なし | Lambda が自動で設定する |
| `SECRETS_PARAMETER_PREFIX` | `aws` のとき必須 | なし | SSM パラメータのプレフィックス(例: `/hanachan/dev/`) |

### logging

#### Logger

| Field | Detail |
|-------|--------|
| Intent | JSON の構造化ログと秘密情報の伏せ字を提供する |
| Requirements | 1.4, 5.3, 6.2, 8.4 |

**Responsibilities & Constraints**
- すべてのログに `stage` と `mode` を含める
- 既知の秘密のキー(例: `authorization`、`cookie`、`secret`、`password`、`token`)を redact する

**Contracts**: Service [x]

##### Service Interface
```typescript
import type { Logger } from 'pino';

function createLogger(config: Pick<AppConfig, 'stage' | 'connectionMode' | 'logLevel'>): Logger;
```
- Postconditions: 返す Logger は `stage`、`mode` を常に出力し、redact 対象のキーの値は `[Redacted]` になる

### services

#### ServiceRegistry

| Field | Detail |
|-------|--------|
| Intent | サービス定義を、接続モードに応じたローカル実装または AWS 実装へ解決する |
| Requirements | 2.4, 8.1, 8.2, 8.3, 8.7 |

**Responsibilities & Constraints**
- 解決は初回呼び出し時に行い、結果を同じレジストリ内で再利用する(起動時に AWS へ接続しない)
- モードの判断はレジストリだけが行い、サービス実装はモードを知らない
- `local` のとき AWS の実装を一切生成しない(2.4)

**Dependencies**
- Inbound: 後続機能の `FeatureModule`、SecretProvider — サービスの取得 (P0)
- Outbound: ConfigLoader が作る `AppConfig` (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface ServiceContext {
  readonly config: AppConfig;
  readonly logger: Logger;
}

interface ServiceDefinition<T> {
  readonly name: string;
  createLocal(context: ServiceContext): T;
  createAws(context: ServiceContext, aws: AwsSettings): T;
}

interface ServiceRegistry {
  resolve<T>(definition: ServiceDefinition<T>): T;
}

function createServiceRegistry(context: ServiceContext): ServiceRegistry;
```
- Preconditions: `connectionMode = aws` のとき `context.config.aws` が定義されている(`loadConfig` が保証する)
- Postconditions: 同じ定義への複数回の `resolve` は同じインスタンスを返す
- Invariants: `connectionMode = local` のとき `createAws` は呼ばれない

#### SecretProvider

| Field | Detail |
|-------|--------|
| Intent | 秘密情報を取得する。ローカルは環境変数、AWS は SSM の SecureString |
| Requirements | 2.4, 5.2 |

**Responsibilities & Constraints**
- ローカル: 環境変数 `SECRET_<NAME>`(名前は大文字とアンダースコアに正規化)を読む
- AWS: `secretsPrefix + name` の SSM パラメータを復号して取得し、プロセス内でキャッシュする
- 値は戻り値でのみ返し、ログに出さない
- 取得できないときは `SecretNotFoundError` を投げる(名前のみを含め、値は含めない)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface SecretProvider {
  getSecret(name: string): Promise<string>;
}

class SecretNotFoundError extends Error {
  readonly secretName: string;
}

const secretProviderDefinition: ServiceDefinition<SecretProvider>;
```
- Preconditions: `name` は英数字、ハイフン、アンダースコア、スラッシュのみ
- Postconditions: 成功時は空でない文字列を返す
- Invariants: 取得した値はログとエラーメッセージに含まれない

**Implementation Notes**
- Integration: 基盤自身が `ServiceDefinition` の動作例として使う。後続仕様は同じ形でサービスを追加する
- Validation: 名前の形式は正規表現で検証し、不正なら `SecretNotFoundError` ではなく `TypeError` にする
- Risks: SSM の失敗時はリトライせず、呼び出し側へエラーを返す(後続機能が方針を決める)

### http

#### AppFactory

| Field | Detail |
|-------|--------|
| Intent | ミドルウェア、基盤の経路、後続機能のモジュールを組み立てる |
| Requirements | 1.5 |

**Contracts**: Service [x]

##### Service Interface
```typescript
import type { Hono } from 'hono';

interface AppVariables {
  readonly requestId: string;
}
type AppEnv = { Variables: AppVariables };

interface FeatureModule {
  readonly name: string;
  register(app: Hono<AppEnv>, services: ServiceRegistry): void;
}

interface CreateAppOptions {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly services: ServiceRegistry;
  readonly modules: readonly FeatureModule[];
}

function createApp(options: CreateAppOptions): Hono<AppEnv>;
```
- Preconditions: `modules` の `name` は重複しない(重複したら `createApp` が `Error` を投げる)
- Postconditions: 基盤の経路(`/`、`/healthz`)は常に登録される。モジュールは基盤の経路を上書きできない
- Invariants: すべてのリクエストがリクエストログと共通のエラー処理を通る

#### RequestLog

| Field | Detail |
|-------|--------|
| Intent | リクエストごとの記録 |
| Requirements | 6.1 |

**Contracts**: State [x]

##### ログのスキーマ
| フィールド | 内容 |
|-----------|------|
| `time` | 日時(ISO 8601) |
| `requestId` | リクエスト ID(Lambda が付ける ID があれば利用し、なければ生成) |
| `method` | HTTP メソッド |
| `path` | 経路(クエリ文字列は含めない) |
| `status` | 応答の状態コード |
| `durationMs` | 処理時間 |
| `stage`、`mode` | 環境名と接続モード |

#### ErrorHandler

| Field | Detail |
|-------|--------|
| Intent | 未検出と予期しないエラーを統一して応答する |
| Requirements | 1.3, 1.4, 6.2 |

**Contracts**: API [x]

##### API Contract
| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| ANY | 未定義の経路 | - | `404` と本文 `{ "error": "not_found" }` | - |
| ANY | 処理中の例外 | - | `500` と本文 `{ "error": "internal_error", "requestId": "..." }` | - |

- 500 の本文にはスタックトレースや内部メッセージを含めない
- 例外はエラーレベルで、`requestId`、エラー名、メッセージ、スタックを付けてログに残す(秘密情報を含む可能性があるキーは Logger が伏せる)

#### Routes / TopPageView

| Field | Detail |
|-------|--------|
| Intent | トップページとヘルスチェックを提供する |
| Requirements | 1.1, 1.2 |

**Contracts**: API [x]

##### API Contract
| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | `/` | - | `200` と HTML(サイト名と、非公式ファンサイトである旨) | 500 |
| GET | `/healthz` | - | `200` と `{ "status": "ok" }` | 500 |

- `/healthz` は外部サービスに接続しない(ローカルと AWS の両方で、接続なしで応答する)
- Lambda Web Adapter の起動確認(`AWS_LWA_READINESS_CHECK_PATH=/healthz`)にも使う

### entry

#### Server

| Field | Detail |
|-------|--------|
| Intent | 設定を読み込み、アプリを組み立てて待ち受ける |
| Requirements | 2.3, 8.4 |

**Responsibilities & Constraints**
- `loadConfig` が失敗したら、全エラーの名前と理由を標準エラーに出力し、終了コード 1 で終了する
- 起動時に、`stage`、`mode`、`port` を含む起動ログを1行出す
- 後続機能は、`modules` に `FeatureModule` を追加するだけで有効になる

### container

#### Dockerfile / docker compose

**Responsibilities & Constraints**
- マルチステージ: ビルド段階で全依存を入れて `tsc` でビルドし、実行段階では `npm ci -w app --omit=dev` で app の本番依存だけを入れる
- ベースイメージは `public.ecr.aws/docker/library/node:24-slim`。`COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter` で Adapter を組み込む
- `ENV PORT=8080`、`ENV AWS_LWA_READINESS_CHECK_PATH=/healthz`。起動コマンドは `node dist/server.js`
- 非 root ユーザーで実行する。`.env` と秘密情報はコンテキストから除外する(`.dockerignore`)
- `docker-compose.yml` は `CONNECTION_MODE=local`、`APP_STAGE=dev` を設定し、ポートを公開する。ローカルの起動は `docker compose up --build` の1コマンド

### infra

#### FoundationStack

| Field | Detail |
|-------|--------|
| Intent | 関数、関数 URL、CloudFront、ログ、IAM を1つのスタックで作る |
| Requirements | 3.1〜3.6、4.1〜4.5、6.3 |

**Responsibilities & Constraints**
- Lambda 関数: `DockerImageFunction`(`app/Dockerfile`、ビルドコンテキストはルート)、x86_64、メモリ 512 MB、タイムアウト 30 秒
- 環境変数: `APP_STAGE`、`CONNECTION_MODE=aws`、`SECRETS_PARAMETER_PREFIX=/hanachan/<stage>/`、`PORT`、`AWS_LWA_READINESS_CHECK_PATH`
- 関数 URL: AuthType `AWS_IAM`、呼び出しモードは `BUFFERED`
- CloudFront: `FunctionUrlOrigin.withOriginAccessControl` で関数 URL に接続。ビューアプロトコルは `REDIRECT_TO_HTTPS`、キャッシュは無効(動的応答)、許可メソッドはすべて、オリジンリクエストポリシーは Host ヘッダーを転送しない設定
- CloudFront が関数を呼び出すためのリソースポリシーに、`lambda:InvokeFunctionUrl` と `lambda:InvokeFunction` の両方があることを保証する(不足する場合は明示的に追加する)
- ログ: Lambda のロググループを保持期間 30 日で管理する。stage が `dev` なら削除可能、`prod` なら保持する
- IAM: 関数の実行ロールは、ログ出力と、`/hanachan/<stage>/*` の SSM パラメータの読み取り(`ssm:GetParameter`)だけを許可する。それ以外の権限は付けない
- 出力: `SiteUrl`(`https://<distribution>.cloudfront.net`)
- 常時課金されるリソース(ALB、NAT ゲートウェイ、VPC 常設のインスタンス、プロビジョニング済み同時実行)は作らない

**Contracts**: なし(CDK のスタック)

**Implementation Notes**
- Integration: スタック名とリソース名は `StageRules` が `HanachanFoundation-<stage>` の形で決める。stage は `-c stage=dev` で指定し、未指定ならエラーにする(誤って本番を更新しない)
- Validation: CDK の assertions で、HTTPS のリダイレクト、IAM 認証、OAC、ALB と NAT がないこと、IAM が最小であること、ログの保持期間を検証する
- Risks: 関数のリソースポリシーの不足、ブートストラップ未実施。デプロイ手順に前提として記載し、`deploy-smoke.sh` で検出する

#### StageRules

**Responsibilities & Constraints**
- `Stage` 型の検証、スタック名とリソース名の組み立て、削除ポリシー(`dev` は DESTROY、`prod` は RETAIN)を決める
- 環境間でリソース名が衝突しないようにする(3.5)

## Data Models
永続化するデータはない。ローカルでは環境変数、AWS では SSM のパラメータ(`/hanachan/<stage>/<name>`)が秘密情報の保管先で、値の登録は運用者が行う。スキーマや移行はない。

## Error Handling

### Error Strategy
起動時の設定エラーは、起動を止めて全件を一度に示す(早期失敗)。実行時のエラーは統一された応答に変換し、詳細はログにだけ残す。

### Error Categories and Responses
- **設定エラー(起動時)**: 不足、不正、禁止の組み合わせを名前付きで出力して終了コード 1
- **ユーザーエラー(4xx)**: 未定義の経路は 404
- **システムエラー(5xx)**: 予期しない例外は 500。応答に内部情報を含めず、`requestId` で追跡できる
- **秘密情報の取得失敗**: `SecretNotFoundError`(値を含まない)。呼び出し側(後続機能)が扱う
- **デプロイ失敗**: CloudFormation が自動でロールバックし、前の状態を保つ

### Monitoring
- 構造化ログ(JSON)を標準出力へ出し、AWS では CloudWatch Logs に蓄積される
- 5xx のログは `level=error` で検索できる。アラームは Non-Goals

## Testing Strategy

### Unit Tests
- `loadConfig`: 必須不足(`APP_STAGE`、`CONNECTION_MODE`)、`aws` モードでの `AWS_REGION` と `SECRETS_PARAMETER_PREFIX` の不足、`prod` と `local` の禁止、複数の不足を全件報告 — 2.3、8.5、8.6
- `createServiceRegistry`: `local` で `createAws` が呼ばれない、`aws` で `createLocal` が呼ばれない、同じ定義の結果が再利用される — 2.4、8.1、8.2、8.7
- `secretProviderDefinition`(ローカル): 環境変数から取得、未設定で `SecretNotFoundError`、値がエラーメッセージに含まれない — 5.2
- `createLogger`: `stage` と `mode` が出力され、秘密のキーが `[Redacted]` になる — 5.3、8.4
- `createApp`: モジュール名の重複でエラー、モジュールが基盤の経路を上書きできない — 1.5

### Integration Tests
- `app.request('/')` が 200 と最小の画面(サイト名と非公式の旨)を返す — 1.1
- `app.request('/healthz')` が 200 を返し、外部サービスを呼ばない — 1.2
- 未定義の経路が 404、ハンドラーが例外を投げたとき 500 で本文に内部情報がなく、ログにエラーが残る — 1.3、1.4、6.2
- リクエストログにメソッド、経路、状態、処理時間、モードが含まれる — 6.1
- ダミーの `FeatureModule` を登録して経路が追加できる — 1.5

### インフラのテスト(CDK assertions)
- CloudFront が `redirect-to-https` で、関数 URL が `AWS_IAM`、OAC が設定されている — 4.2、4.3
- ALB、NAT ゲートウェイ、プロビジョニング済み同時実行がない — 6.3
- 実行ロールが SSM の読み取りをプレフィックス配下に限定し、`*` の権限を持たない — 3.6
- stage でスタック名が変わる、`dev` のログは削除可能で `prod` は保持 — 3.3、3.5
- 出力に `SiteUrl` がある — 3.1

### E2E(スクリプト)
- `docker-smoke.sh`: イメージをビルドして起動し、`/` と `/healthz` を確認、必須設定を外して起動失敗を確認、`.env` がイメージに含まれないことを確認 — 2.1、2.3、2.5
- `deploy-smoke.sh`: デプロイ済み URL に HTTPS で `/` と `/healthz` を確認、HTTP が HTTPS へリダイレクトされることを確認、GET と(ハッシュ付きの)POST が CloudFront 経由で届くことを確認、コールドスタート後の応答時間を測る — 3.1、4.1、4.2、4.4、4.5

### Performance
- 通常時のトップページの応答は、CloudFront 経由で3秒以内を目安とする(`deploy-smoke.sh` で測定)
- コールドスタート後の最初の応答がタイムアウトしないこと(関数のタイムアウト 30 秒で、起動確認の完了後に応答する)

## Security Considerations
- 関数 URL は `AWS_IAM` と OAC で、CloudFront 経由のみ到達できる(未認証の直接アクセスは Lambda の起動前に拒否される)
- 公開経路は HTTPS のみ(CloudFront が HTTP をリダイレクト)
- 秘密情報は環境変数の平文やイメージに入れず、SSM の SecureString から実行時に取得する。ログでは redact する
- 実行ロールは最小権限(ログと SSM の読み取りのみ)
- コンテナは非 root で実行する
- Hono の標準ミドルウェア(`secureHeaders`)で基本的なセキュリティヘッダーを付ける
- POST/PUT は CloudFront の OAC の仕様により、`x-amz-content-sha256`(本文の SHA256)が必要になる。基盤は GET のみだが、後続仕様の設計で考慮する(Revalidation Triggers)

## Performance & Scalability
- 負荷の想定は小さい。Lambda の同時実行はアカウントの既定に任せる
- コールドスタートは、軽量なベースイメージ(slim)、本番依存だけのイメージ、Adapter の起動確認で抑える
- キャッシュは基盤では行わない(動的応答のためキャッシュ無効)。後続の情報一覧が DynamoDB のキャッシュを持つ

## Supporting References
- 調査の詳細と代替案: `research.md`
