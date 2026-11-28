# Brief: auth-cognito

## Problem
複数ユーザーが使うため、利用者を識別し、全ページをログイン必須にする必要がある。

## Current State
認証なし。

## Desired Outcome
Cognitoでサインアップ/ログイン/ログアウトでき、2段階認証(TOTP)とGoogleログインが使える。未ログインはログイン画面へ誘導される。

## Approach
Cognito User Pool + Hosted UI(または自前画面)。Googleは外部IdPとして連携。

## Scope
- **In**: User Pool、サインアップ/ログイン/ログアウト、TOTP MFA、Google連携、セッション管理、全ルートの認可、認証メール(Cognito×SES)
- **Out**: 情報表示、新着通知

## Boundary Candidates
- User Pool/アプリクライアント(CDK)
- アプリ側セッションと認可ミドルウェア
- Google IdP連携

## Out of Boundary
- ユーザー設定の通知ON/OFF(new-post-notification)

## Upstream / Downstream
- **Upstream**: platform-foundation
- **Downstream**: info-feed, new-post-notification

## Existing Spec Touchpoints
- **Extends**: なし
- **Adjacent**: platform-foundation(ルーティング/CDK)

## Constraints
Google OAuth設定とプライバシーポリシーが必要。SESサンドボックスに注意。
