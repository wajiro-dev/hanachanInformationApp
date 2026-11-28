# Brief: platform-foundation

## Problem
後続機能(認証・情報一覧・通知)を載せる共通の実行基盤がない。

## Current State
空のリポジトリ(cc-sddのみ導入済み)。

## Desired Outcome
TypeScriptのWebアプリがDockerイメージとしてローカルで動き、同じイメージがCDKでAWS(Lambdaコンテナ+CloudFront+HTTPS)にデプロイできる。

## Approach
Hono等の軽量フレームワーク + Lambda Web Adapter。IaCはAWS CDK(TypeScript)。

## Scope
- **In**: アプリ雛形、Dockerfile、docker compose、CDKスタック、CloudFront/HTTPS、ヘルスチェック、CI/デプロイ手順
- **Out**: 認証、情報取得、メール送信

## Boundary Candidates
- アプリ雛形とルーティング
- コンテナ化とローカル実行
- AWSインフラ(CDK)

## Out of Boundary
- Cognito設定、SES設定、業務ロジック

## Upstream / Downstream
- **Upstream**: AWSアカウント
- **Downstream**: auth-cognito, info-feed, new-post-notification

## Existing Spec Touchpoints
- **Extends**: なし
- **Adjacent**: なし

## Constraints
TypeScript(Node.js)、AWS、コンテナ。低コスト運用。
