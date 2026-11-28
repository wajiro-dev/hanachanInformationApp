# Brief: ai-chatbot

## Problem
情報一覧を読むだけでなく、大場花菜さんについて対話形式で手軽に知りたい。

## Current State
チャット機能なし。

## Desired Outcome
ログイン済みユーザーがチャット画面で質問でき、Bedrockのモデルが確認済みの情報(info-feedのプロフィール・公式リンク等)を根拠に回答する。会話履歴は保存しない。

## Approach
Lambda(コンテナ)からBedrockを呼び出し、必要に応じて応答ストリーミングを使う。根拠情報をプロンプトに渡し、Guardrailsとシステムプロンプトで範囲を制限する。

## Scope
- **In**: チャット画面、Bedrock呼び出し、根拠情報の参照、ガードレール、ユーザー単位のレート制限、コスト上限
- **Out**: 会話履歴の保存、画像生成、非公式情報の推測回答、管理者向けチャット分析

## Boundary Candidates
- チャットUIと応答ストリーミング
- Bedrock呼び出しとプロンプト/ガードレール
- 根拠情報の取得(info-feed連携)
- 利用制限(レート・コスト)

## Out of Boundary
- 認証(auth-cognito)、情報取得(info-feed)、メール通知

## Upstream / Downstream
- **Upstream**: platform-foundation, auth-cognito, info-feed
- **Downstream**: なし

## Existing Spec Touchpoints
- **Extends**: なし
- **Adjacent**: info-feed(根拠データ)、auth-cognito(ユーザー識別)

## Constraints
Bedrockのモデル有効化とリージョン提供状況、モデル利用規約の確認が必要。実在人物に関する誤情報・誹謗中傷・プライバシー侵害を防ぐこと。プロンプトインジェクション対策。
