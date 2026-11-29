# Technology Stack

## Architecture

サーバーレスのコンテナアプリ。単一の TypeScript アプリを Docker イメージ化し、AWS Lambda(コンテナイメージ + Lambda Web Adapter)で動かす。同じイメージをローカルの Docker でも動かす。

```
ブラウザ ─ CloudFront ─ Lambda(コンテナ: Web アプリ)
                          ├─ Cognito(認証)
                          ├─ DynamoDB(キャッシュ、通知設定)
                          ├─ SES(メール通知)
                          └─ Bedrock(AI チャット)
定期実行: EventBridge ─ Lambda(新着検知)
```

## Core Technologies

- **Language**: TypeScript(Node.js、LTS)
- **Web framework**: Hono を第一候補(軽量で Lambda と相性が良い。最終決定は platform-foundation の設計で行う)
- **Container**: Docker + Lambda Web Adapter
- **IaC**: AWS CDK(TypeScript)
- **AWS**: CloudFront、Lambda、ECR、Cognito、DynamoDB、SES、Bedrock、EventBridge

## Key Technical Decisions

- **TypeScript 統一**: アプリ、Lambda、CDK を同一言語にする。PHP は採用しない
- **Lambda コンテナ**: 低コスト・サーバー管理不要。ALB や常時稼働サーバーは使わない
- **キャッシュは DynamoDB(TTL)**: 外部サイトへの取得負荷を抑える。表示時の取得は必ずキャッシュ経由
- **X は公式埋め込み**: 自前で取得・保存しない
- **TypeScript は 6.0 系に固定**: typescript-eslint が 7.x に未対応のため。対応後に更新を検討する
- **Lambda Web Adapter を採用**: Lambda Web Functions(Node.js 専用のネイティブ HTTP 実行)はコンテナ非対応のため見送り。将来の再検討対象
- **関数 URL は AWS_IAM + CloudFront OAC**: POST/PUT は本文の SHA256(`x-amz-content-sha256`)が必要
- **Node.js は 24 を使う**: ローカルも `.nvmrc` に合わせる
- **履歴を持たない AI チャット**: 会話内容は保存しない。Guardrails、レート制限、コスト上限を設ける

## Development Standards

### Type Safety
TypeScript の strict モード。`any` は避ける。

### Code Quality
ESLint と Prettier を使う。具体的な設定は platform-foundation で決める。

### Testing
単体テストと、主要フローの統合テストを用意する(テストランナーは platform-foundation で決める)。外部サービス(Bedrock、SES、外部サイト)はモックして検証する。

### Security
- 秘密情報(API キー、OAuth クライアントシークレット等)をリポジトリに入れない。AWS Secrets Manager または SSM Parameter Store を使う
- IAM は最小権限にする
- 全ルートで認証を必須にする(ヘルスチェックなど明示した例外を除く)

## Development Environment

### Required Tools
Node.js(LTS)、Docker、AWS CLI、AWS CDK

### Common Commands
```bash
# Dev: docker compose up(確定は platform-foundation)
# Build: docker build
# Test: npm test
# Deploy: npx cdk deploy
```

## External Prerequisites

- SES は本番アクセス申請が必要(初期はサンドボックス)
- Google ログインには Google Cloud の OAuth 設定とプライバシーポリシーが必要
- Bedrock はモデルの有効化、リージョンの提供状況、利用規約を事前に確認する

---
_Document standards and patterns, not every dependency_
