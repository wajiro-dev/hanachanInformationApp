# Design Document

## Overview
本機能は、ファンサイトの利用者を識別し、全ページをログイン必須にする認証を提供する。利用者は、メールアドレスとパスワード、または Google アカウントでログインできる。ログイン画面とサインアップ画面は、本アプリ内の自前画面である。認証基盤は Amazon Cognito のユーザープールを使う。

**Users**: ファン(サインアップ、ログイン、ログアウト、パスワード再設定)、後続機能の開発者(認証済みユーザーの取得)、運用者(Google と SES の事前設定)。

**Impact**: 基盤(platform-foundation)の `createApp` が、認証ゲートを必須の引数として受け取るようになり、トップページを含む全ルートが保護される。基盤の CDK スタックは、CloudFront のディストリビューションを公開するだけで、認証用のスタック(`AuthStack`)を別に追加する。

### Goals
- 要件 1〜8 を満たす認証(サインアップ、ログイン、ログアウト、パスワード再設定、Google ログイン)
- 登録順に依存せず、後続機能の新しいルートもデフォルトで保護される
- 同じメールの Google とパスワードのアカウントが同一ユーザー(同じ識別子)になる
- サインアップ後、確認コードの入力に成功したら、パスワードの再入力なしでそのままログイン状態になる
- ローカルの Docker で、AWS なしに全画面が動く

### Non-Goals
- 2段階認証(TOTP)
- 情報一覧、通知の ON/OFF 設定、AI チャットの機能
- 管理者向けのユーザー管理、アカウント削除、メールアドレスの変更
- ユーザーごとの設定の保存(識別子 `sub` を後続機能が自分のデータのキーに使う)
- 独自ドメインの導入(導入時はコールバック URL の見直しが要る。Revalidation Triggers 参照)

## Boundary Commitments

### This Spec Owns
- Cognito のユーザープール、アプリクライアント、Cognito ドメイン、Google の外部 IdP、Pre sign-up トリガー(`AuthStack`)
- 認証画面(ログイン、サインアップ、確認コード入力、パスワード再設定の依頼と実行、プライバシーポリシー)と、その送信 API(`/auth/*`)
- ログイン状態の保持(Cookie)、期限切れ時の更新、ログアウト
- 全ルートのログイン必須化(認証ゲートと公開パスの許可リスト)
- 認証済みユーザーの情報(`CurrentUser`: `id`、`email`)を後続機能へ提供する契約
- 認証メールの文面(検証メッセージのテンプレート)
- 認証設定の SSM パラメータ(`/hanachan/<stage>/auth/config`)

### Out of Boundary
- 情報一覧の内容とトップページの中身(info-feed)。本仕様はアカウントバー(ログアウト導線)の部品だけを提供する
- 通知の ON/OFF、新着メール(new-post-notification)。メール送信の仕組みは Cognito の認証メールだけを扱う
- AI チャット(ai-chatbot)
- ユーザーの追加属性やプロフィールの保存
- 基盤の CloudFront、関数 URL、実行ロールの構成変更(ディストリビューションの公開を除く)

### Allowed Dependencies
- platform-foundation: `FeatureModule`、`ServiceRegistry`、`ServiceDefinition`、`SecretProvider`、`Logger`、`createApp`、`FoundationStack` の `distribution`
- 外部: Amazon Cognito、Amazon SES、Google OAuth、SSM Parameter Store、Secrets Manager(CDK のデプロイ時のみ)
- ライブラリ: `aws-jwt-verify`、`@aws-sdk/client-cognito-identity-provider`
- 依存方向: 後続機能(feed、notification、chatbot)は本機能の公開インターフェース(`auth/index.ts`)にだけ依存する。本機能は後続機能に依存しない

### Revalidation Triggers
- `CurrentUser` の形(項目の追加・削除、`id` の意味の変更)
- 公開パスの許可リストの変更(`/auth/` 配下は予約済み)
- Cookie の名前、有効期間、属性の変更
- 認証設定の SSM パラメータの項目の変更
- ログイン状態の保持期間の変更
- CloudFront のドメイン(独自ドメインの導入を含む)の変更。Cognito のコールバック URL、Google のリダイレクト URI、SES の送信元の見直しが要る
- 関数 URL の認証方式、または CloudFront の経路の変更(特に POST の `x-amz-content-sha256`)
- Google の OAuth クライアントの差し替え、ユーザープールの作り直し(`sub` が変わる)

## Architecture

### Existing Architecture Analysis
- アプリは Hono の単一サーバー。`createApp({config, logger, services, modules})` が、リクエストログ、`secureHeaders`、基盤のルート(`/`、`/healthz`)、機能モジュールの順に組み立てる
- 外部サービスは `ServiceDefinition`(`createLocal` / `createAws`)で登録し、`ServiceRegistry` が接続モードで解決する。秘密情報は `SecretProvider`(AWS では SSM、ローカルでは環境変数)で読む
- CloudFront は、全メソッド、キャッシュなし、Cookie とクエリを転送する設定。関数 URL は `AWS_IAM` で、POST は `x-amz-content-sha256` が必要
- 実行ロールには `/hanachan/<stage>/*` の `ssm:GetParameter` があり、Cognito の未認証 API は IAM を要しない。実行ロールの変更は不要

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Browser --> CloudFront
    CloudFront --> AppLambda
    subgraph AppLambda[App Lambda]
        Gate[Auth gate]
        AuthRoutes[Auth routes and pages]
        Provider[AuthProvider]
        FeatureModules[Feature modules]
    end
    Gate --> FeatureModules
    Gate --> Provider
    AuthRoutes --> Provider
    Provider --> CognitoApi[Cognito user pool APIs]
    Provider --> CognitoDomain[Cognito OAuth endpoints]
    Provider --> SsmConfig[SSM auth config]
    CognitoDomain --> Google
    CognitoApi --> SES
    CognitoDomain --> PreSignUp[Pre sign-up trigger]
    PreSignUp --> CognitoApi
```

**Architecture Integration**:
- Selected pattern: ポートとアダプタ。`AuthProvider` を境界にして、Cognito 版とローカル版を `ServiceDefinition` で切り替える
- Domain/feature boundaries: ゲート(全ルートの保護)、認証ルート(画面と API)、プロバイダー(外部との通信)、セッション(Cookie)を分け、ゲートと認証ルートは `AuthProvider` のインターフェースだけを見る
- Existing patterns preserved: feature-first の構成、`FeatureModule`、`ServiceDefinition`、Result 型、NodeNext の `.js` 付き相対 import
- New components rationale: 認証モジュール(`app/src/auth/`)、`AuthStack`、Pre sign-up トリガー。基盤には、ゲートの受け口と `CurrentUser` の型だけを足す
- Steering compliance: 全ルートで認証必須(tech.md)、秘密情報はリポジトリに入れない、IAM は最小権限、TypeScript の strict と `any` なし

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | サーバー描画の HTML + 小さなクライアントスクリプト(外部ファイル、依存なし) | 認証フォームの送信(SHA256 ヘッダー付き fetch)とエラー表示 | OAC の POST 制約のため必須 |
| Backend / Services | Hono 4.13、`@aws-sdk/client-cognito-identity-provider` 3.1179.0、`aws-jwt-verify` 5.2.1 | 認証 API、ゲート、トークン検証 | バージョンは `npm` の公開から 7 日以上経過したものを固定する |
| Data / Storage | Cognito ユーザープール、SSM Parameter Store(設定) | ユーザーと認証情報の保管、アプリへの設定の受け渡し | アプリ側に DB は持たない |
| Messaging / Events | Amazon SES(Cognito 経由)、Cognito の Pre sign-up トリガー(Lambda) | 認証メール、Google とパスワードのアカウント統合 | 送信元はコンテキストで指定 |
| Infrastructure / Runtime | AWS CDK 2.278(`AuthStack`)、`NodejsFunction`(esbuild 0.28.2)、Node.js 24 | ユーザープール一式のデプロイ、トリガーのバンドル | トリガーは別の小さな Lambda |

## File Structure Plan

### Directory Structure
```
app/src/auth/
├── index.ts               # 公開インターフェース(後続機能が import してよい唯一の入口)
├── types.ts               # AuthTokens、AuthError、AuthResult、SessionCheck の型
├── provider.ts            # AuthProvider インターフェースと authProviderDefinition
├── settings.ts            # 認証設定(SSM の JSON)のスキーマと読み込み
├── cognito-provider.ts    # Cognito 版 AuthProvider(API 呼び出し、OAuth、JWT 検証、エラー変換)
├── local-provider.ts      # ローカル版 AuthProvider(メモリ上、確認コード固定)
├── password-policy.ts     # パスワード規則の判定と表示文言(CDK の設定と同じ値)
├── messages.ts            # 失敗の種別ごとの日本語の定型文と HTTP 状態コード
├── session.ts             # 認証 Cookie の読み書き(名前、属性、有効期間)
├── oauth-state.ts         # Google ログインの state、PKCE の生成、検証、一時 Cookie
├── gate.ts                # 認証ゲート(公開パスの許可リスト、更新、未認証の応答)
├── same-origin.ts         # POST の Origin と Content-Type の検査
├── current-user.ts        # getCurrentUser(c)
├── routes.ts              # createAuthModule: 画面と /auth/* API の登録
├── client-script.ts       # ブラウザ用スクリプトの本文と配信(/auth/assets/client.js)
└── views/
    ├── layout.ts          # 認証画面の共通レイアウト(非公式の表示、プライバシーへのリンク)
    ├── login-page.ts      # ログイン画面(Google ボタン含む)
    ├── signup-page.ts     # サインアップ画面(入力と確認コードの 2 段階を 1 画面で切り替える)
    ├── confirm-page.ts    # 確認コード入力画面(パスワードを引き継げない場合の単独の入口、再送)
    ├── forgot-page.ts     # パスワード再設定の依頼画面
    ├── reset-page.ts      # 再設定コードと新パスワードの入力画面
    └── privacy-page.ts    # プライバシーポリシー(公開)

app/test/auth/             # src/auth と同じ構成でテストを置く

infra/
├── lib/auth-stack.ts      # ユーザープール、クライアント、ドメイン、Google IdP、トリガー、SSM 設定
└── lambda/pre-signup/handler.ts  # Pre sign-up トリガー(アカウント統合)
```

### Modified Files
- `app/src/app.ts` — `gate` を必須の引数に追加し、基盤ルートと機能モジュールより前に `app.use('*', gate)` する
- `app/src/server.ts` — 認証プロバイダーを解決し、ゲートと認証モジュールを組み立てる
- `app/src/http/feature-module.ts` — `AppVariables` に `user`(`CurrentUser | undefined`)を追加し、`CurrentUser` 型を定義する
- `app/src/http/routes.ts`、`app/src/views/top-page.ts` — トップページにアカウントバー(メールとログアウト)を表示する
- `app/src/views/html.ts`(新規) — HTML エスケープを、トップページと認証画面で共有する
- `app/package.json` — 依存の追加(`aws-jwt-verify`、`@aws-sdk/client-cognito-identity-provider`)
- `app/test/http/app.test.ts` ほか — ゲートを受け取る新しいシグネチャへ更新する
- `infra/lib/foundation-stack.ts` — `distribution` を公開プロパティにする
- `infra/lib/stage.ts` — 認証スタック名とリソース名の規則を追加する
- `infra/bin/infra.ts` — `AuthStack` を追加し、基盤のドメインを渡す
- `infra/package.json`、`infra/tsconfig.json` — `esbuild`、`@types/aws-lambda`、トリガー用の SDK を追加し、`lambda` を型検査の対象にする
- `README.md` — 認証のデプロイ前提(Google、SES)とローカルでの動作を追記する
- `.kiro/steering/structure.md` — `auth` モジュールの実績を反映する

## System Flows

### サインアップから確認まで

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as App
    participant C as Cognito
    B->>A: POST auth signup with email and password
    A->>C: SignUp
    C-->>B: confirmation code by email
    A-->>B: ok and show code step
    Note over B: password kept in page memory only
    B->>A: POST auth confirm with code and password
    A->>C: ConfirmSignUp
    A->>C: InitiateAuth with password
    C-->>A: tokens
    A-->>B: set cookies and next top
```

確認コードの段階で `password` が失われている場合は、`ConfirmSignUp` だけを行い、ログイン画面へ誘導する。確認後の `InitiateAuth` が失敗しても、確認は完了済みとしてログイン画面へ誘導する。

### Google ログインとアカウント統合

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as App
    participant C as Cognito
    participant G as Google
    participant T as Pre sign-up trigger
    B->>A: GET auth google
    A->>A: create state and verifier cookie
    A-->>B: redirect to Cognito authorize with identity_provider Google
    B->>C: authorize
    C->>G: sign in and consent
    G-->>C: verified email
    C->>T: PreSignUp_ExternalProvider
    T->>C: link Google identity to password profile
    C-->>B: redirect to auth callback with code
    B->>A: GET auth callback
    A->>A: check state
    A->>C: exchange code with verifier
    C-->>A: id access refresh tokens
    A->>A: verify id token
    A-->>B: set cookies and redirect to top
```

state の不一致、Google の拒否、トリガーの拒否(確認済みのメールなし)は、すべてログイン画面に戻して理由を表示する。トークンの交換に失敗した場合も同じ。

### 認証ゲート

```mermaid
flowchart TD
    Req[Request] --> Public{Public path}
    Public -->|yes| Next[Continue]
    Public -->|no| HasCookie{Token cookies}
    HasCookie -->|none| Deny[Unauthenticated response]
    HasCookie -->|present| Verify[Verify id token]
    Verify -->|ok| SetUser[Set user and continue]
    Verify -->|expired| Refresh[Refresh with refresh token]
    Verify -->|invalid| Clear[Clear cookies]
    Refresh -->|ok| SetUser
    Refresh -->|fail| Clear
    Clear --> Deny
```

未認証の応答は、`GET`/`HEAD` で `Accept` に `text/html` を含む場合はログイン画面へ 302、それ以外は 401 の JSON(`{"error":"unauthenticated"}`)。後続機能が追加するルートは、公開パスに含まれない限りこの経路を通る。

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | サインアップでアカウント作成と確認コード送信 | AuthRoutes、CognitoAuthProvider、AuthStack | `POST /auth/signup`、`signUp` | - |
| 1.2 | 正しい確認コードで確認済みにし、そのままログイン | AuthRoutes、ClientScript、CognitoAuthProvider | `POST /auth/confirm`、`confirmSignUp`、`signIn` | サインアップから確認まで |
| 1.3 | 誤り・期限切れの確認コードと再送 | AuthRoutes、ConfirmPage | `POST /auth/confirm`、`POST /auth/resend` | - |
| 1.4 | 登録済みメールで推測されない応答 | AuthRoutes、CognitoAuthProvider | `signUp` の既存メールの扱い | - |
| 1.5 | パスワード規則の違反を拒否し規則を表示 | PasswordPolicy、SignupPage、AuthStack | `checkPasswordPolicy` | - |
| 1.6 | 未確認はログイン不可 | CognitoAuthProvider、AuthStack | `signIn` の `unconfirmed` | - |
| 1.7 | 誰でもサインアップ可 | AuthStack | `selfSignUpEnabled` | - |
| 1.8 | パスワードを引き継げない確認はログイン画面へ | AuthRoutes、ConfirmPage | `POST /auth/confirm` の `next` | サインアップから確認まで |
| 2.1 | 正しい資格情報でログイン | AuthRoutes、SessionCookies | `POST /auth/login`、`signIn` | - |
| 2.2 | 共通のエラーメッセージ | AuthRoutes、CognitoAuthProvider、AuthStack | `invalid_credentials`、`PreventUserExistenceErrors` | - |
| 2.3 | ログアウトでログイン画面へ | AuthRoutes、SessionCookies、ClientScript | `POST /auth/logout`、`signOut` | - |
| 2.4 | ログアウト後は保護ページから誘導 | AuthGate | ゲートの未認証応答 | 認証ゲート |
| 2.5 | 失敗の連続で一時制限と表示 | CognitoAuthProvider、AuthRoutes | `locked_out`(Cognito 標準のロックアウト) | - |
| 3.1 | 再設定の依頼で同一の案内 | AuthRoutes、CognitoAuthProvider | `POST /auth/forgot`、`forgotPassword` | - |
| 3.2 | 再設定の実行 | AuthRoutes、CognitoAuthProvider | `POST /auth/reset`、`confirmForgotPassword` | - |
| 3.3 | 誤った再設定コードと再依頼 | AuthRoutes、ResetPage | `code_invalid`、`code_expired` | - |
| 4.1 | Google ログインでログイン状態へ | AuthRoutes、OAuthState、CognitoAuthProvider | `GET /auth/google`、`GET /auth/callback` | Google ログイン |
| 4.2 | 未登録のメールはアカウント作成 | PreSignUpTrigger | `PreSignUp_ExternalProvider` | Google ログイン |
| 4.3 | 同じメールは同一ユーザー | PreSignUpTrigger | `AdminLinkProviderForUser` | Google ログイン |
| 4.4 | 拒否・失敗はログイン画面で表示 | AuthRoutes、LoginPage | `google_denied` | Google ログイン |
| 4.5 | 確認済みメールなしは拒否 | PreSignUpTrigger、AuthRoutes | `google_email_unverified` | Google ログイン |
| 4.6 | Google の導線からプライバシーへ | LoginPage、AuthLayout、PrivacyPage | `GET /privacy` | - |
| 5.1 | ログイン状態の間は再ログイン不要 | AuthGate、SessionCookies | 更新トークンによる再発行 | 認証ゲート |
| 5.2 | 保持は最長 1 日 | AuthStack、SessionCookies | 更新トークン 1 日、Cookie の Max-Age 1 日 | - |
| 5.3 | 期限後はログイン画面へ | AuthGate | 更新失敗時の未認証応答 | 認証ゲート |
| 5.4 | 不正・改ざん・失効は未ログイン扱い | AuthGate、CognitoAuthProvider | `verifySession` の `invalid` | 認証ゲート |
| 5.5 | ログアウト後は未ログイン | AuthRoutes、SessionCookies | Cookie の削除、`signOut` | - |
| 6.1 | 未ログインのページ要求はログイン画面へ | AuthGate | 302 | 認証ゲート |
| 6.2 | 画面遷移を伴わない要求は 401 | AuthGate | 401 JSON | 認証ゲート |
| 6.3 | 許可リスト以外は全ルートで必須 | AuthGate、`createApp` | `PUBLIC_PATHS` | 認証ゲート |
| 6.4 | ログイン済みはログイン画面から誘導 | AuthRoutes | 画面ルートのリダイレクト | - |
| 6.5 | 新しいルートも既定で保護 | `createApp`、AuthGate | 必須の `gate` 引数 | 認証ゲート |
| 7.1 | 一意の識別子とメールを後続へ提供 | AuthGate、CurrentUser | `getCurrentUser`、`CurrentUser` | 認証ゲート |
| 7.2 | 方式によらず同一の識別子 | PreSignUpTrigger | リンク後は同じ `sub` | Google ログイン |
| 7.3 | 取得できなければ未ログイン扱い | AuthGate | 後続の処理を呼ばない | 認証ゲート |
| 8.1 | サイト名入りの認証メール | AuthStack | 検証メッセージのテンプレート | - |
| 8.2 | 送信失敗は表示し再送を選べる | AuthRoutes、CognitoAuthProvider | `delivery_failed` | - |
| 8.3 | 機密を画面やログに出さない | AuthRoutes、Logger | ログの許可項目、Redact | - |
| 8.4 | 暗号化された接続のみ | Foundation の CloudFront、SessionCookies | HTTPS リダイレクト、Secure 属性 | - |
| 8.5 | 非公式の表示とプライバシーの案内 | AuthLayout、PrivacyPage、AccountBar | 共通レイアウトのフッター | - |
| 8.6 | 送信環境の制限の文書化と誤表示の防止 | README、CognitoAuthProvider | `delivery_failed` | - |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| AuthProvider | Port | 認証の外部操作の抽象 | 1〜5、7、8.2 | なし | Service |
| CognitoAuthProvider | Adapter | Cognito の API と OAuth の呼び出し、JWT 検証 | 1〜5、7、8.2 | Cognito (P0)、SSM 設定 (P0)、aws-jwt-verify (P0) | Service |
| LocalAuthProvider | Adapter | AWS なしで動く代替 | 1〜5(ローカル) | なし | Service |
| AuthSettings | Config | SSM の認証設定の読み込み | 4、5 | SecretProvider (P0) | State |
| SessionCookies | Session | 認証 Cookie の読み書き | 2.1、2.3、5、8.4 | Hono cookie ヘルパー (P0) | State |
| OAuthState | Session | Google ログインの state と PKCE | 4.1、4.4 | node:crypto (P0) | Service |
| AuthGate | HTTP | 全ルートの保護、更新、未認証の応答 | 2.4、5、6、7 | AuthProvider (P0)、SessionCookies (P0) | Service |
| SameOriginGuard | HTTP | POST の Origin と Content-Type の検査(CSRF) | 8.4 | AuthSettings (P1) | Service |
| AuthRoutes | HTTP | 画面と `/auth/*` API | 1〜4、6.4、8 | AuthProvider (P0)、SessionCookies (P0)、OAuthState (P0) | API |
| ClientScript | UI | SHA256 ヘッダー付きの送信と表示 | 1〜4(OAC の制約) | なし | API |
| PasswordPolicy | Domain | パスワード規則 | 1.5、3.2 | なし | Service |
| AuthStack | Infra | ユーザープール一式 | 1.7、5.2、8.1 | FoundationStack (P0)、Secrets Manager (P0) | State |
| PreSignUpTrigger | Infra | アカウント統合 | 4.2、4.3、4.5、7.2 | Cognito (P0) | Event |

### Port and Adapters

#### AuthProvider

| Field | Detail |
|-------|--------|
| Intent | 認証の外部操作を、画面とゲートから隠す |
| Requirements | 1.1〜1.6、2.1〜2.2、2.5、3.1〜3.3、4.1、5、7.1 |

**Responsibilities & Constraints**
- 画面とゲートは `AuthProvider` だけを見る。Cognito の型、例外、URL を外へ出さない
- すべての失敗は `AuthError` に変換し、例外を投げない(想定外は `unavailable`)
- 機密(パスワード、コード、トークン)をログに出さない

**Dependencies**
- Inbound: AuthRoutes、AuthGate — 認証の操作(P0)
- Outbound: なし
- External: 実装による

**Contracts**: Service [x]

##### Service Interface
```typescript
export interface AuthTokens {
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
}

export interface CurrentUser {
  readonly id: string;
  readonly email: string;
}

export type AuthErrorKind =
  | 'invalid_input'
  | 'invalid_password'
  | 'invalid_credentials'
  | 'unconfirmed'
  | 'locked_out'
  | 'code_invalid'
  | 'code_expired'
  | 'delivery_failed'
  | 'rate_limited'
  | 'google_denied'
  | 'google_email_unverified'
  | 'unavailable';

export interface AuthError {
  readonly kind: AuthErrorKind;
}

export type AuthResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AuthError };

export type SessionCheck =
  | { readonly kind: 'ok'; readonly user: CurrentUser }
  | { readonly kind: 'expired' }
  | { readonly kind: 'invalid' };

export interface GoogleLoginStart {
  readonly redirectUrl: string;
}

export interface AuthProvider {
  signUp(input: { email: string; password: string }): Promise<AuthResult<void>>;
  confirmSignUp(input: { email: string; code: string }): Promise<AuthResult<void>>;
  resendConfirmation(input: { email: string }): Promise<AuthResult<void>>;
  signIn(input: { email: string; password: string }): Promise<AuthResult<AuthTokens>>;
  forgotPassword(input: { email: string }): Promise<AuthResult<void>>;
  confirmForgotPassword(input: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<AuthResult<void>>;
  startGoogleLogin(input: { state: string; codeChallenge: string }): Promise<AuthResult<GoogleLoginStart>>;
  completeGoogleLogin(input: { code: string; codeVerifier: string }): Promise<AuthResult<AuthTokens>>;
  verifySession(tokens: AuthTokens): Promise<SessionCheck>;
  refresh(input: { refreshToken: string }): Promise<AuthResult<AuthTokens>>;
  signOut(input: { accessToken: string }): Promise<void>;
}
```
- Preconditions: `email` は小文字へ正規化済み、`password` はパスワード規則を事前検査済み
- Postconditions: `signUp` は、メールが登録済みでも成功を返す(要件 1.4。未確認の既存ユーザーには確認コードを再送し、その失敗は無視する)。`forgotPassword` は、メールが未登録・確認コードを送れない場合も成功を返し、レート超過と送信失敗のみ失敗にする。`refresh` が返す `AuthTokens` の `refreshToken` は、入力と同じ値(Cognito は更新で更新トークンを回さない)
- Invariants: 同じ人物には、ログインの方式によらず同じ `CurrentUser.id` を返す

**Implementation Notes**
- Integration: `authProviderDefinition: ServiceDefinition<AuthProvider>` として登録する。`createAws` は Cognito 版、`createLocal` はローカル版を返す。Cognito 版は設定(SSM)を最初の利用時に読み、結果をキャッシュする
- Validation: エラー変換の表(`UserNotConfirmedException` → `unconfirmed`、`NotAuthorizedException` → `invalid_credentials`(メッセージが `Password attempts exceeded` なら `locked_out`)、`CodeMismatchException` → `code_invalid`、`ExpiredCodeException` → `code_expired`、`InvalidPasswordException` → `invalid_password`、`CodeDeliveryFailureException`/`InvalidEmailRoleAccessPolicyException` → `delivery_failed`、`LimitExceededException`/`TooManyRequestsException`/`TooManyFailedAttemptsException` → `rate_limited`、その他 → `unavailable`)を、アダプタの単体テストで固定する
- Risks: SES サンドボックスや未確認ユーザーのログイン時に Cognito が返す例外の種類は、実環境で確認する(research.md 参照)

#### CognitoAuthProvider

| Field | Detail |
|-------|--------|
| Intent | Cognito の API、OAuth エンドポイント、JWT 検証を使った `AuthProvider` の実装 |
| Requirements | 1〜5、7、8.2 |

**Responsibilities & Constraints**
- パスワード系: `SignUp`、`ConfirmSignUp`、`ResendConfirmationCode`、`InitiateAuth`(`USER_PASSWORD_AUTH`、`REFRESH_TOKEN_AUTH`)、`ForgotPassword`、`ConfirmForgotPassword`、`GlobalSignOut` を、アプリクライアント ID だけで呼ぶ(IAM 署名なし)
- Google: `https://<cognito-domain>/oauth2/authorize`(`identity_provider=Google`、`scope=openid email`、`code_challenge_method=S256`)の URL を作り、戻りの `code` を `/oauth2/token` で交換する
- `InitiateAuth` が追加のチャレンジを返したときは、想定外として `unavailable` にする(MFA は無効のため)
- ID トークンは `aws-jwt-verify` で検証し(署名、有効期限、発行者、クライアント ID、`token_use=id`)、`sub` と `email` から `CurrentUser` を作る。期限切れだけが `expired`、それ以外の失敗は `invalid`

**Dependencies**
- Inbound: `authProviderDefinition`(P0)
- Outbound: AuthSettings — Cognito の ID、ドメイン、リダイレクト先(P0)
- External: Cognito ユーザープールの API(P0)、Cognito の OAuth エンドポイント(P0)、`aws-jwt-verify`(P0)

**Contracts**: Service [x]

**Implementation Notes**
- Integration: Cognito クライアントと `fetch`、`jwt` 検証器はコンストラクターで注入し、テストで差し替える
- Validation: 呼び出しに渡す内容(`USER_PASSWORD_AUTH`、`ClientId`、メールの正規化)と、エラー変換の表をモックで検証する
- Risks: 外部通信のタイムアウトは `AbortSignal.timeout(10_000)` で制限し、超えたら `unavailable`

#### LocalAuthProvider

| Field | Detail |
|-------|--------|
| Intent | AWS に接続せずに、全画面とゲートを確認できる代替実装 |
| Requirements | 1〜5(ローカルでの確認用) |

**Responsibilities & Constraints**
- ユーザー、確認状態、トークンをメモリ上に持つ。トークンは不透明なランダム文字列で、`verifySession` はメモリ上の表で判定する
- 確認コードと再設定コードは固定の `000000`。ログには出さない
- Google ログインは、外部へ出ずに `GET /auth/callback?code=local-google&state=...` へ遷移し、`local-google@example.com` のユーザーでログインする
- ローカル接続でのみ解決される(基盤が prod でのローカル接続を禁止している)

**Contracts**: Service [x]

### Session and HTTP

#### SessionCookies

| Field | Detail |
|-------|--------|
| Intent | 認証 Cookie の読み書きを 1 か所に集める |
| Requirements | 2.1、2.3、5.1、5.2、5.5、8.4 |

**Contracts**: State [x]

##### State Management
- State model: `hn_id`(ID トークン)、`hn_at`(アクセストークン)、`hn_rt`(更新トークン)
- Attributes: `HttpOnly`、`SameSite=Lax`、`Path=/`、`Max-Age=86400`、AWS 接続では `Secure`(ローカルは HTTP のため付けない)
- Persistence & consistency: サーバーは状態を持たない。更新トークンの失効は Cognito が管理し、ブラウザの Cookie は `Max-Age` で消える
- Concurrency strategy: 並行する複数のリクエストが同時に更新しても、Cognito は更新トークンを回さないため整合性が保たれる

```typescript
export interface SessionCookieOptions {
  readonly secure: boolean;
}
export function readTokens(c: Context): AuthTokens | undefined;
export function writeTokens(c: Context, tokens: AuthTokens, options: SessionCookieOptions): void;
export function clearTokens(c: Context, options: SessionCookieOptions): void;
```

#### OAuthState

| Field | Detail |
|-------|--------|
| Intent | Google ログインの CSRF 対策(state)と PKCE |
| Requirements | 4.1、4.4 |

**Contracts**: Service [x]

```typescript
export interface OAuthStart {
  readonly state: string;
  readonly codeChallenge: string;
}
export function beginOAuth(c: Context, options: SessionCookieOptions): OAuthStart;
export function consumeOAuth(c: Context, state: string): { readonly codeVerifier: string } | undefined;
```
- `beginOAuth` は、`state` と `code_verifier` を 32 バイトの乱数から作り、`hn_oauth`(HttpOnly、SameSite=Lax、Max-Age=600)に保存する
- `consumeOAuth` は、戻りの `state` が Cookie と定数時間比較で一致した場合だけ `code_verifier` を返し、Cookie を削除する

#### AuthGate

| Field | Detail |
|-------|--------|
| Intent | 公開パス以外のすべての要求にログインを要求し、期限切れを更新する |
| Requirements | 2.4、5.1、5.3、5.4、6.1〜6.3、6.5、7.1、7.3 |

**Dependencies**
- Inbound: `createApp`(P0)
- Outbound: AuthProvider(P0)、SessionCookies(P0)、Logger(P1)

**Contracts**: Service [x]

```typescript
export const PUBLIC_PATHS: readonly string[] = [
  '/healthz', '/login', '/signup', '/signup/confirm',
  '/forgot-password', '/reset-password', '/privacy',
];
export const PUBLIC_PREFIXES: readonly string[] = ['/auth/'];

export interface AuthGateOptions {
  readonly provider: AuthProvider;
  readonly cookies: SessionCookieOptions;
  readonly logger: Logger;
}
export function createAuthGate(options: AuthGateOptions): MiddlewareHandler<AppEnv>;
```
- Preconditions: ルート登録より前に取り付けられる
- Postconditions: 許可されたリクエストでは、`c.get('user')` に `CurrentUser` が入る。公開パスでもセッションが有効なら `user` を入れる(ログイン済みの画面遷移の判定用)。拒否時は、ページ要求を `/login` へ 302、それ以外を 401 JSON で返し、後続の処理を呼ばない。トークンが不正・失効なら Cookie を削除する
- Invariants: 公開パスの照合は、パスの正規化(末尾のスラッシュ、大文字小文字の揺れ、`..`)の後に、完全一致またはプレフィックスで行う。許可リストに無いパスは常に拒否する

**Implementation Notes**
- Validation: パスの揺れ(`/healthz/`、`//healthz`、`/Login`)、公開パスの許可リストの固定、更新の成功と失敗、不正なトークンのテストを置く
- Risks: `/auth/` 配下は予約済み。後続機能がこの配下に保護すべきルートを置くと、保護されない(Revalidation Triggers に記載、テストで予約を確認)

#### SameOriginGuard

| Field | Detail |
|-------|--------|
| Intent | `POST /auth/*` に、同一オリジンの `application/json` だけを許す |
| Requirements | 8.4(CSRF 対策) |

**Contracts**: Service [x]

```typescript
export function createSameOriginGuard(
  allowedOrigin: (c: Context<AppEnv>) => Promise<string>,
): MiddlewareHandler<AppEnv>;
```
- `Origin` ヘッダーが許可するオリジン(AWS では SSM の設定のリダイレクト先のオリジン、ローカルではリクエストの URL のオリジン)と一致し、`Content-Type` が `application/json` の場合だけ通す。不一致は 403

#### AuthRoutes

| Field | Detail |
|-------|--------|
| Intent | 認証の画面と API を `FeatureModule` として登録する |
| Requirements | 1〜4、6.4、8.2、8.3 |

**Contracts**: API [x]

##### API Contract
| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | /login、/signup、/signup/confirm、/forgot-password、/reset-password、/privacy | クエリの `email`(確認、再設定の画面のみ) | HTML。ログイン済みなら認証画面は `/` へ 302(`/privacy` は除く) | - |
| POST | /auth/signup | `{email, password}` | `{ok:true, next}`(`next` は確認画面) | 400 `invalid_input`/`invalid_password`、429、502 `delivery_failed` |
| POST | /auth/confirm | `{email, code, password?}` | `password` があり確認後のログインに成功したら `{ok:true, next:'/'}` と認証 Cookie。`password` がない、またはログインに失敗したら `{ok:true, next:'/login?confirmed=1'}`(確認は完了している) | 400 `code_invalid`/`code_expired`、429 |
| POST | /auth/resend | `{email}` | `{ok:true}` | 429、502 `delivery_failed` |
| POST | /auth/login | `{email, password}` | `{ok:true, next:'/'}` と認証 Cookie | 401 `invalid_credentials`、403 `unconfirmed`、429 `locked_out` |
| POST | /auth/logout | `{}` | `{ok:true, next:'/login'}` と Cookie の削除 | - |
| POST | /auth/forgot | `{email}` | `{ok:true, next}`(`next` は再設定画面。登録の有無によらず同一) | 429、502 `delivery_failed` |
| POST | /auth/reset | `{email, code, newPassword}` | `{ok:true, next:'/login'}` | 400 `invalid_password`/`code_invalid`/`code_expired`、429 |
| GET | /auth/google | なし | 302 で Cognito の authorize へ(ログイン済みなら `/` へ) | 開始できない場合は `/login?error=<kind>` へ 302 |
| GET | /auth/callback | `code`、`state`、`error`、`error_description` | 認証 Cookie を付けて `/` へ 302、失敗は `/login?error=<kind>` へ 302 | - |
| GET | /auth/assets/client.js | なし | `application/javascript` | - |

- `POST /auth/*` は、SameOriginGuard を通す。失敗の本文は `{ok:false, error:{kind, message}}`。メッセージは日本語の定型文で、入力した値(パスワード、コード)を含めない
- `POST /auth/confirm` は、確認に成功し、かつ `password` が渡されたときだけ、続けて `signIn` を行う。パスワードはこの要求の処理中にだけ使い、保存せず、ログにも出さない。確認後のログインの失敗は、確認の成否に影響させず、ログイン画面へ誘導する
- `POST /auth/login` は、メールまたはパスワードの誤りを、どちらか特定できない共通の文言にする
- ログには、イベント名(`auth.login`、`auth.signup` など)、結果の種別、リクエスト ID のみを出し、メール、パスワード、コード、トークンは出さない(基盤の Redact に加えて、呼び出し側でも渡さない)
- 確認・再設定の画面は、メールをクエリで受け取り、HTML エスケープして表示する
- Google の戻り(`/auth/callback`)で、`error=access_denied` は `google_denied`、`error_description` に `PreSignUp failed` を含む場合は `google_email_unverified`、それ以外の失敗は `google_denied` とする

#### ClientScript

| Field | Detail |
|-------|--------|
| Intent | フォームの送信を、本文の SHA256 付きの `fetch` にする |
| Requirements | 1〜4(OAC の制約) |

- `form[data-auth-form]` の `submit` を横取りし、入力を JSON にして `crypto.subtle.digest('SHA-256', body)` の 16 進を `x-amz-content-sha256` に付けて `POST` する。応答の `next` へ遷移し、`error.message` をフォームの `role="alert"` の領域へ表示する
- サインアップ画面は、入力の段階と確認コードの段階を 1 画面で切り替える。サインアップが成功しても画面を遷移せず、入力したパスワードを JavaScript のメモリ上にだけ保持し(`sessionStorage`、`localStorage`、Cookie、URL には保存しない)、確認コードの送信時に `password` として渡す。画面を閉じる、再読み込みする、別の端末で開くと、パスワードは失われる。そのときは `/signup/confirm?email=...` の画面でコードを入力し、確認後はログイン画面へ誘導される
- `[data-auth-logout]` のクリックで `POST /auth/logout`(空の JSON)を同じ方法で送る
- 外部ファイルで配信する(インラインにしない)。依存ライブラリは使わない

#### PasswordPolicy

| Field | Detail |
|-------|--------|
| Intent | パスワード規則を 1 か所に定義し、事前検査と表示に使う |
| Requirements | 1.5、3.2 |

```typescript
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_RULES_TEXT: string;
export function checkPasswordPolicy(password: string): boolean;
```
- 規則: 10 文字以上、英大文字、英小文字、数字をそれぞれ 1 文字以上(記号は不要)。CDK のユーザープール設定と同じ値にし、テストで両者の一致を確かめる。最終判断は Cognito(`InvalidPasswordException`)で、アプリの事前検査は応答を早めるためのもの

### Infrastructure

#### AuthStack

| Field | Detail |
|-------|--------|
| Intent | ユーザープール一式と、アプリへの設定の受け渡しを定義する |
| Requirements | 1.7、5.2、8.1、4(Google) |

**Contracts**: State [x]

**Responsibilities & Constraints**
- ユーザープール: セルフサインアップ有効、メールをサインイン名に使う、メールの自動検証、確認方式はコード、MFA 無効、アカウント回復はメールのみ、パスワード規則(上記)、削除ポリシーは `removalPolicy(stage)`、本番は削除保護
- メール: `sesFromEmail`(コンテキスト)があれば SES の送信元に使い、なければ Cognito の既定。件名と本文にサイト名を含める(確認コードと再設定コードで共通。コードは `{####}`)
- アプリクライアント: シークレットなし、`USER_PASSWORD_AUTH` を有効、認可コードのグラントのみ(スコープは `openid` と `email`)、コールバックとサインアウトの URL は `https://<CloudFront のドメイン>/auth/callback` と `/login`、`PreventUserExistenceErrors` 有効、更新トークン 1 日、アクセス・ID トークン 1 時間、トークンの失効を有効にする
- Cognito ドメイン: `hanachan-<stage>-<account>`
- Google の外部 IdP: クライアント ID はコンテキスト `googleClientId`、シークレットは Secrets Manager の `hanachan/<stage>/google-oauth`(JSON の `clientSecret`)の動的参照。属性は `email`、`email_verified`、`sub` を対応付ける。どちらかの指定がなければ、synth を明示的なエラーで失敗させる
- Pre sign-up トリガー: `NodejsFunction`(Node.js 24、`infra/lambda/pre-signup/handler.ts`)。権限は同じアカウントとリージョンの `userpool/*` に対する `ListUsers`、`AdminCreateUser`、`AdminSetUserPassword`、`AdminLinkProviderForUser`、`AdminDeleteUser` のみ
- 設定: `/hanachan/<stage>/auth/config`(String)に、`{region, userPoolId, clientId, cognitoDomain, redirectUri, logoutUri}` を JSON で書く

**Dependencies**
- Inbound: アプリ(SSM を読む)(P0)
- Outbound: FoundationStack — `distribution.distributionDomainName`(P0)
- External: Secrets Manager、SES(P1)

**Implementation Notes**
- Integration: スタック名は `HanachanAuth-<stage>`、基盤は変更せず `distribution` を公開するだけ。基盤を先、認証を後にデプロイする(認証が基盤を参照する一方向)
- Validation: CDK の assertions で、上記の各設定、IAM の許可範囲、SSM の設定、Google 未指定時のエラーをテストする
- Risks: Google のクライアントシークレット(動的参照)が CloudFormation のイベントに現れない構成であることを、デプロイ時に確認する

#### PreSignUpTrigger

| Field | Detail |
|-------|--------|
| Intent | Google のログインを、同じメールのパスワードのアカウントに結び付ける |
| Requirements | 4.2、4.3、4.5、7.2 |

**Contracts**: Event [x]

##### Event Contract
- Subscribed events: Cognito の Pre sign-up(`PreSignUp_SignUp`、`PreSignUp_AdminCreateUser` は何もせず通す。`PreSignUp_ExternalProvider` を処理する)
- Published events: なし
- Ordering / delivery guarantees: Cognito が同期で呼ぶ。失敗(例外)はログインの失敗になる

```typescript
export interface PreSignUpDeps {
  readonly cognito: Pick<CognitoIdentityProviderClient, 'send'>;
}
export function createPreSignUpHandler(deps: PreSignUpDeps): (event: PreSignUpTriggerEvent) => Promise<PreSignUpTriggerEvent>;
```
- 処理: (1) `email_verified` が `true` でなければ `google_email_unverified` で拒否する。(2) 同じメールのパスワードのプロファイル(`EXTERNAL_PROVIDER` 以外)を `ListUsers` で探し、`UNCONFIRMED` なら `AdminDeleteUser` で削除する。(3) 該当がなければ、`AdminCreateUser`(メール確認済み、通知なし)と `AdminSetUserPassword`(ランダムな永続パスワード)で作る。(4) `AdminLinkProviderForUser` で、Google の ID(`event.userName` の最初の `_` より後)を結び付ける
- 冪等性: Cognito は結び付き済みの Google の ID に対してはトリガーを呼ばないため、通常は 1 つの ID につき 1 回だけ実行される。再実行で失敗した場合は、例外のままログインの失敗にし、再試行に任せる
- Postconditions: Google のユーザーが以後サインインすると、結び付け先のパスワードのプロファイルのトークン(同じ `sub`)が出る

**Implementation Notes**
- Validation: 既存のパスワードのアカウントあり、未確認のアカウントあり、アカウントなし、メール未確認、`PreSignUp_SignUp` の素通りを、Cognito クライアントのモックでテストする
- Risks: 同時に 2 回呼ばれた場合の競合は、結び付けの失敗としてログインの失敗になる(再試行で解消)。許容する

## Data Models

### Domain Model
- 認証済みユーザー(`CurrentUser`): `id`(Cognito の `sub`)と `email`。アプリ側に永続化しない。後続機能は `id` を自分のデータのキーにする
- 認証トークンの組(`AuthTokens`): ID、アクセス、更新。Cookie にだけ保存する
- 不変条件: 同じメールのユーザーは 1 つのパスワードのプロファイルに集約される(Google は結び付く)

### Data Contracts & Integration
- 認証設定(SSM `/hanachan/<stage>/auth/config`、JSON):

| 項目 | 型 | 説明 |
|------|----|------|
| `region` | string | ユーザープールのリージョン |
| `userPoolId` | string | ユーザープール ID |
| `clientId` | string | アプリクライアント ID |
| `cognitoDomain` | string | `<prefix>.auth.<region>.amazoncognito.com` |
| `redirectUri` | string | `https://<CloudFront>/auth/callback` |
| `logoutUri` | string | `https://<CloudFront>/login` |

- アプリは zod で検証し、不足や不正は `unavailable` として扱い、ログに設定名の欠落だけを残す
- 認証 Cookie と一時 Cookie: 上記の SessionCookies、OAuthState を参照

## Error Handling

### Error Strategy
- すべての外部呼び出しの失敗は `AuthError` に変換し、画面と API は種別ごとの定型文を返す。内部のメッセージや例外は利用者に出さない(基盤の `createErrorHandler` が想定外を 500 で受ける)
- 入力が空、またはメールの形式が不正な場合は、外部を呼ぶ前に `invalid_input` で返す

### Error Categories and Responses
- **User Errors**(4xx): 入力不正、パスワード規則違反(規則を表示)、確認コードの誤りと期限切れ(再送の導線)、資格情報の誤り(共通の文言)、メール未確認(確認コード入力へ誘導)
- **System Errors**(5xx): Cognito の障害は `unavailable` として「しばらくしてからやり直してください」を表示する。メール送信の失敗は `delivery_failed` として、成功を装わず再送を促す
- **Rate limits**(429): `locked_out`(ログインの連続失敗)、`rate_limited`(コードの再送、再設定の依頼の過多)。待つよう表示する

### Monitoring
- 構造化ログに、イベント名、結果の種別(`ok` またはエラーの種別)、リクエスト ID を出す。`unavailable` と `delivery_failed` は `warn` 以上で出す。機密は出さない

## Testing Strategy

### Unit Tests
- `PasswordPolicy`: 10 文字未満、大文字・小文字・数字の欠落、境界、`PASSWORD_MIN_LENGTH` と CDK の設定の一致 — 1.5、3.2
- `CognitoAuthProvider` のエラー変換: 例外ごとの `AuthErrorKind`(特に `NotAuthorizedException` のロックアウト判定、`UsernameExistsException` で成功を返し再送を試みる)、`USER_PASSWORD_AUTH` の呼び出し内容 — 1.4、1.6、2.2、2.5、8.2
- `CognitoAuthProvider` の `verifySession`: 有効、期限切れ、署名不正、別クライアントのトークン — 5.4、7.3
- `OAuthState`: state の一致、不一致、再利用、Cookie の属性、PKCE の challenge の導出 — 4.1、4.4
- `SessionCookies`: 属性(`HttpOnly`、`SameSite=Lax`、`Max-Age=86400`、`Secure` の切り替え)、削除 — 5.2、5.5、8.4

### Integration Tests
- ゲートと `createApp`(ローカル版プロバイダー): 公開パス以外の拒否(ページは 302、API は 401)、パスの揺れ、後続のモジュールが追加した新しいルートの既定の保護、有効なセッションでの通過と `getCurrentUser` — 2.4、6.1〜6.5、7.1、7.3
- 期限切れの ID トークンと有効な更新トークンで、再発行と Cookie の更新を伴って通る。更新の失敗で Cookie が消え、未認証になる — 5.1、5.3
- サインアップ → 確認コード入力で、パスワードの再入力なしにログイン状態になる流れ、続けてログアウト(ローカル版)。`password` なしの確認は、確認済みになってログイン画面へ誘導される。確認後のログインが失敗しても確認は完了する。登録済みのメールのサインアップが同一の応答になる — 1.1〜1.4、1.8、2.1〜2.3
- パスワード再設定: 登録の有無によらず同一の応答、誤ったコード、期限切れのコード — 3.1〜3.3
- Google のコールバック: 成功、`error=access_denied`、`PreSignUp failed`、state の不一致 — 4.1、4.4、4.5
- `SameOriginGuard`: Origin の不一致、`application/x-www-form-urlencoded` の拒否 — 8.4
- ログに、パスワード、コード、トークンが含まれない — 8.3

### Infra Tests
- `AuthStack` のテンプレート: セルフサインアップ、メールのサインイン、MFA 無効、パスワード規則、更新トークン 1 日、シークレットなしのクライアント、`PreventUserExistenceErrors`、コールバック URL、Google IdP、Cognito ドメイン、SSM の設定、トリガーの権限の範囲、SES の有無の切り替え、Google 未指定のエラー — 1.7、5.2、8.1
- `PreSignUpTrigger`: 統合の 4 つの分岐と素通り — 4.2、4.3、4.5、7.2

### E2E(実環境、デプロイ後の確認)
- `dev` で、サインアップ → メール受信 → 確認コード入力でそのままログイン → ログアウトを実機で行う。画面を再読み込みしてからコードを入力した場合の動作(ログイン画面への誘導)も確認する — 1、2、8.1
- Google ログイン、同じメールでパスワードのアカウントが先にある場合と、Google が先の場合の両方で、`sub` が同じになる — 4.3、7.2
- SES のサンドボックスで未検証の宛先に送ったときの応答を確認する — 8.6
- ブラウザの `fetch` による POST が CloudFront と関数 URL の OAC を通る。Cookie の合計サイズが収まる — 8.4(research.md のリスク)

## Security Considerations
- トークンは HttpOnly の Cookie にだけ置き、JavaScript から読めない。`Secure` は AWS 接続で必須
- CSRF: `SameSite=Lax`、POST は JSON のみ、Origin の一致を必須にする
- ユーザー列挙: ログインと再設定は共通の応答、サインアップは登録済みでも同一の応答。ただし、未確認のユーザーのログインでは `unconfirmed` が返る(確認の導線のため。実環境での挙動を確認し、必要なら共通の文言へ寄せる)
- アカウント統合は、確認済みのメールを持つ Google と、メール確認済みのパスワードのプロファイルだけに限る。未確認のプロファイルは結び付けず、削除してから作り直す
- サインアップ時のパスワードは、確認コードの入力までブラウザのメモリ上にだけ保持し、永続的なストレージや URL に置かない。サーバーは、確認後のログインのためにこの要求の処理中だけ受け取る
- 機密(パスワード、コード、トークン)はログと画面に出さない。Google のクライアントシークレットはリポジトリに入れず、Secrets Manager で渡す
- 認証画面の応答には、基盤の `secureHeaders` が適用される

## Supporting References
- [research.md](./research.md) — OAC と POST の制約、アカウント統合の調査、判断の経緯
