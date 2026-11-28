# Brief: info-feed

## Problem
大場花菜さんの情報が各所に散らばっており、まとめて見られない。

## Current State
情報一覧なし。公式サイトにはRSSがなく、公式ブログは更新停止の可能性がある。

## Desired Outcome
ログイン後、プロフィール、Xの公式埋め込み、公式リンク、(取得可能なら)新着情報を一覧できる。

## Approach
静的なプロフィール/リンクに加え、Xは公式埋め込み。自動取得は許可確認済みの情報源のみ、DynamoDB(TTL)でキャッシュ。

## Scope
- **In**: 情報一覧画面、プロフィール、X公式埋め込み、公式リンク集、許可された情報源の取得とキャッシュ
- **Out**: SNSスクレイピング、画像/文章の転載、メール通知

## Boundary Candidates
- 表示画面
- 情報源アダプタ(取得+キャッシュ)

## Out of Boundary
- 認証、通知配信

## Upstream / Downstream
- **Upstream**: platform-foundation, auth-cognito
- **Downstream**: new-post-notification

## Existing Spec Touchpoints
- **Extends**: なし
- **Adjacent**: auth-cognito

## Constraints
各情報源の規約・robots.txtを遵守。情報源の取得可否はrequirements段階で調査。
