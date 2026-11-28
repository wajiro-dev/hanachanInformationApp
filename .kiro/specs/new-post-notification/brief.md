# Brief: new-post-notification

## Problem
ユーザーが新着情報を自分で見に行く必要がある。

## Current State
通知なし。

## Desired Outcome
新着を検知し、通知をONにしたユーザーにSESでメール送信する。ユーザーは通知のON/OFFと配信停止ができる。

## Approach
EventBridgeのスケジュール + Lambdaで新着検知、SESで送信。通知設定はDynamoDBに保存。

## Scope
- **In**: 新着検知、SES送信、通知設定、配信停止、重複送信防止
- **Out**: Xの投稿を自前で監視・保存すること

## Boundary Candidates
- 新着検知ジョブ
- メール送信
- ユーザー通知設定

## Out of Boundary
- 情報取得の実装(info-feed)、認証(auth-cognito)

## Upstream / Downstream
- **Upstream**: auth-cognito, info-feed
- **Downstream**: なし

## Existing Spec Touchpoints
- **Extends**: なし
- **Adjacent**: info-feed(取得結果/キャッシュ共有)

## Constraints
SESは本番アクセス申請が必要。通知対象は規約上取得が許可された情報源のみ。特定電子メール法に沿い配信停止手段を用意する。
