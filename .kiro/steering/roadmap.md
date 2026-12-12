# Roadmap

## Overview
=LOVE 大場花菜さんの情報をまとめる、複数ユーザー向けの非公式ファンサイト。Node.js(TypeScript)製の簡易アプリをコンテナ化し、AWS上のLambdaコンテナで動かす。全ページログイン必須(Cognito: Googleログイン)。新着はSESでメール通知し、Bedrockを使ったAIチャットボットを提供する。

## Approach Decision
- **Chosen**: TypeScript(Hono等) + Lambdaコンテナイメージ(Lambda Web Adapter) + CloudFront + Cognito + DynamoDB + SES、IaCはAWS CDK(TypeScript)。同一イメージをローカルDockerでも動作させる。
- **Why**: 低コスト・サーバー管理不要・AWSマネージド機能を活用でき、コンテナ要件も満たす。
- **Rejected alternatives**: PHP(Bref/Laravel)は言語をTypeScriptに統一する方針により不採用。Lightsail Containers/ECS Fargate+ALBは固定費が高く簡易アプリには過剰。App Runnerは新規受付状況が不確実なため除外。

## Scope
- **In**: 大場花菜さんの情報一覧、Cognitoによるログイン/ログアウト・Googleログイン、新着のメール通知、AIチャットボット(Bedrock)、コンテナ化とAWSデプロイ。
- **Out**: SNS投稿のスクレイピング・自前保存・転載、画像/文章の無断転載、管理用の大規模CMS。

## Constraints
- 言語はTypeScript(Node.js)。AWSで公開し、コンテナで動作すること。
- SNSの規約を遵守する。SNSからの自動取得はしない。自動取得は許可が確認できた情報源(公式ブログRSS等)に限る。
- SESは本番アクセス申請が必要。GoogleログインにはOAuth設定とプライバシーポリシーが必要。
- 独自ドメインはRoute 53で公開直前に導入する(後回し)。それまではCloudFrontの標準URL(HTTPS)を使う。独自ドメイン導入時はACM証明書(CloudFront用はus-east-1)、SESの送信元ドメイン認証、Googleログインのリダイレクト先を見直す。
- 公式サイト(equal-love.jp)にはRSSがない。公式ブログ(Ameba)は2022年11月から更新が止まっている(確認済み)。新着の取得元は公式サイトのNEWS/SCHEDULE(タイトル・日付・カテゴリ・リンクのみ。大場花菜さんと＝LOVE全体に絞る)。利用規約は確認できず許可も得ていないため、自動取得は運営者の個人利用の範囲に限る条件付き機能とし、公開・共有する場合は許可の取得か無効化が必要(info-feed の要件で定義)。

- AIチャットはBedrock利用。モデル有効化とリージョン提供状況、利用規約の確認、実在人物に関する誤情報・誹謗中傷の防止(Guardrails等)、レート制限とコスト上限が必要。会話履歴は保存しない。

## Boundary Strategy
- **Why this split**: 基盤・認証・情報表示・通知で責任範囲が独立し、個別に実装・テスト・レビューできる。
- **Shared seams to watch**: 認証済みユーザー情報の受け渡し(auth→feed/notification/chatbot)、情報取得結果とキャッシュの共有(feed→notification/chatbot)、IaCスタックの分割。

## Specs (dependency order)
- [x] platform-foundation -- TypeScriptコンテナアプリの土台、ローカルDocker、CDKによるAWSデプロイ、CloudFront+HTTPS。Dependencies: none
- [x] auth-cognito -- Cognitoログイン/ログアウト、Googleログイン、全ページログイン必須化。Dependencies: platform-foundation
- [x] info-feed -- 大場花菜さんの情報一覧(公式サイト新着の取得と絞り込み、取得結果キャッシュ)。Dependencies: platform-foundation, auth-cognito
- [ ] new-post-notification -- 新着検知、SESメール通知、通知ON/OFF設定、配信停止。Dependencies: auth-cognito, info-feed
- [ ] ai-chatbot -- Bedrockを使ったAIチャット(認証済みユーザー限定、info-feedの情報を根拠に回答、履歴保存なし)。Dependencies: platform-foundation, auth-cognito, info-feed
