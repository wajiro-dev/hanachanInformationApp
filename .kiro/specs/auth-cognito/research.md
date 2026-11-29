# Research & Design Decisions

---
**Purpose**: auth-cognito の設計に至るまでの調査結果と判断の根拠を残す。

---

## Summary
- **Feature**: `auth-cognito`
- **Discovery Scope**: Complex Integration(既存の基盤アプリへの拡張 + 新規の AWS リソース + 外部 IdP)
- **Key Findings**:
  - 基盤は Lambda 関数 URL(AWS_IAM)+ CloudFront OAC のため、ブラウザからの `POST` は本文の SHA256(`x-amz-content-sha256`)がないと拒否される。HTML フォームの標準送信は使えず、認証画面の送信は JavaScript の `fetch` で行う必要がある
  - 自前画面でも、Google ログインだけは Cognito のドメイン(`/oauth2/authorize`、`/oauth2/token`)が必要になる。パスワード系の操作は、未認証で呼べる Cognito API(SignUp、InitiateAuth など)をサーバー側から呼べるため、実行ロールに IAM の追加は要らない
  - 同じメールの Google とパスワードのアカウントを統合するには、Pre sign-up トリガーで `AdminLinkProviderForUser` を呼ぶ必要がある。未確認のパスワードアカウントがあると事前乗っ取りの危険があるため、トリガー側で対処する
  - Cognito 側と CloudFront 側で相互参照があるため、アプリが使う認証設定は CloudFormation の直接参照ではなく SSM パラメータ経由で渡す

## Research Log

### ブラウザからの POST と OAC の制約
- **Context**: 要件 1〜4 は、サインアップやログインのフォーム送信(POST)を含む。基盤の設計に「後続仕様への制約」として記録されている
- **Sources Consulted**: CloudFront 開発者ガイド(Lambda 関数 URL への OAC)、AWS ネットワーキングブログ、re:Post の事例
- **Findings**:
  - `POST`/`PUT` では、クライアントが本文の SHA256 を計算して `x-amz-content-sha256` に入れる。入れないと `InvalidSignatureException` になる
  - ブラウザでは `crypto.subtle.digest('SHA-256', ...)` で計算できる(HTTPS と localhost で利用可)
  - 本文が `application/x-www-form-urlencoded` だと Base64 化される事例がある。`application/json` にすると避けられる
- **Implications**: 認証の送信は JSON の `fetch` に統一し、ハッシュ付きヘッダーを付ける小さなクライアントスクリプトを提供する。JavaScript を無効にした環境ではフォームが動かないが、許容する。この制約は Revalidation Trigger に残す

### 自前画面で Cognito を使う方式
- **Context**: ログイン画面は自前画面に決まっている(要件の確認結果)
- **Findings**:
  - パスワード系: SignUp、ConfirmSignUp、ResendConfirmationCode、InitiateAuth(`USER_PASSWORD_AUTH`)、ForgotPassword、ConfirmForgotPassword、GlobalSignOut は、IAM 署名なしで呼べる。クライアントはシークレットなしの公開クライアントでよい
  - Google: ブラウザを `/oauth2/authorize?identity_provider=Google` へ遷移させると、Cognito 標準のログイン画面を出さずに Google へ進む。戻りの `code` は PKCE つきでサーバーが `/oauth2/token` と交換する
  - Cognito ドメイン(ホスト名のプレフィックス)は作る必要がある。画面そのものは使わない
  - `PreventUserExistenceErrors` を有効にすると、存在しないユーザーのログインとパスワード再設定の応答が、存在するユーザーと区別しにくくなる
  - 連続失敗のロックアウトは Cognito が標準で行う(失敗が続くと一時的に拒否)
- **Implications**: アプリ側に認証情報の保管庫は持たない。ブラウザには HttpOnly の Cookie でトークンを持たせる

### SignUp での既存メールの扱い(要件 1.4)
- **Findings**: Cognito の SignUp は、登録済みのメールで `UsernameExistsException` を返す。`PreventUserExistenceErrors` では防げない
- **Implications**: アプリ側で「確認コードを送りました」という同じ応答にそろえる。既存ユーザーが未確認なら確認コードを再送し、確認済みなら何も送らない(再送の失敗は無視する)。画面の文言は「届かない場合は登録済みの可能性があるので、ログインかパスワード再設定を試す」とする

### Google とパスワードのアカウント統合(要件 4.2、4.3、7.2)
- **Sources Consulted**: Cognito 開発者ガイド(Linking federated users)、AdminLinkProviderForUser の API リファレンス、実装事例
- **Findings**:
  - 既定では、Google ログインは `Google_<id>` という別プロファイルを作る。同じメールでもパスワードのプロファイルとは別人になる
  - Pre sign-up トリガー(`PreSignUp_ExternalProvider`)で、`AdminLinkProviderForUser` により Google の ID を既存のパスワードのプロファイルへ結び付けられる。結び付いたあとは、Google でログインしても常に結び付き先のプロファイルでトークンが出る(`sub` が同じ)
  - 結び付けの宛先(DestinationUser)は存在している必要がある。ソース(SourceUser)は、まだ一度もログインしていないフェデレーションのユーザーに限る
  - 未確認のパスワードのプロファイルへ結び付けると、メールを持たない第三者が先に登録したアカウントを、本人が使う形になる(事前乗っ取り)。また未確認のプロファイルへの結び付けは API が拒否する事例がある
  - Google が先、パスワードが後の順序では、後から作るパスワードのプロファイルを結び付けられない
- **Implications**: Pre sign-up トリガーで次の順に処理する。(1) Google のメールが確認済みでなければ拒否する。(2) 同じメールの未確認のパスワードのプロファイルがあれば削除する。(3) 確認済みのパスワードのプロファイルがなければ、メール確認済み・ランダムな永続パスワードで作る。(4) Google を結び付ける。これで常にパスワードのプロファイルが先に存在し、順序の問題がなくなる。(3)で作ったプロファイルは、のちに「パスワード再設定」でパスワードを設定できる

### 認証メール(要件 8.1、8.2、8.6)
- **Findings**:
  - 確認コードとパスワード再設定コードのメールは、User Pool の検証メッセージのテンプレートを共有する。件名と本文はサイト名入りの共通文面にする
  - 既定の Cognito のメール送信は上限が小さい(1日 50 通程度)。本番は SES の検証済み送信元を指定する
  - SES がサンドボックスの間は、検証済みの宛先にしか届かない。届かない場合に Cognito がエラーを返すかどうかは実環境での確認が必要
- **Implications**: 送信元は CDK のコンテキスト(`sesFromEmail`)で指定する。未指定なら Cognito 既定の送信にする(dev 用)。メール送信の失敗(`CodeDeliveryFailureException` など)は `delivery_failed` として画面に出し、成功を装わない

### ログイン状態の保持(要件 5)
- **Findings**:
  - Cognito の更新トークンの有効期間は 60 分〜10 年で指定できる。更新しても期間は延びない(発行時から固定)
  - アクセス・ID トークンは 5 分〜1 日(既定 1 時間)
  - ID トークンの署名は JWKS で検証できる。`aws-jwt-verify`(AWS Labs 製、5.2.1)は JWKS のキャッシュ込みで検証できる
- **Implications**: 更新トークンの有効期間を 1 日にすると「最後のログインから最長 1 日」を満たす。Cookie の有効期間も 1 日にする。ID トークンは 1 時間で、期限が切れたら更新トークンで再発行する。ログアウト後も、盗まれた ID トークンは最長 1 時間は有効である(許容し、GlobalSignOut で更新トークンは失効させる)

### 設定の受け渡し(循環参照の回避)
- **Findings**:
  - User Pool のクライアントはコールバック URL に CloudFront のドメインが要る(認証スタックが基盤スタックに依存)。アプリの Lambda は User Pool の ID などが要る(基盤が認証に依存)。直接参照すると循環する
  - 基盤の実行ロールは、`/hanachan/<stage>/*` の `ssm:GetParameter` を既に持ち、`SecretProvider` が SSM から読める
- **Implications**: 認証スタックが、設定を JSON の SSM パラメータ `/hanachan/<stage>/auth/config` に書き、アプリが実行時に読む。基盤スタックの変更は、ディストリビューションの公開だけで済む

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A: サーバー経由の Cognito API + HttpOnly Cookie | アプリサーバーが Cognito API と OAuth を中継し、Cookie にトークンを保存 | トークンを JavaScript から隠せる。画面を自前で作れる。IAM 追加なし | 送信は JavaScript の fetch が必須(OAC の制約) | 採用 |
| B: ブラウザから Cognito を直接呼ぶ(Amplify など) | クライアントで SRP などを行う | アプリの POST 経路が不要 | トークンを JavaScript が持つ。サーバー描画のページと相性が悪い。依存が増える | 不採用 |
| C: Cognito の標準ログイン画面 | 画面を Cognito に任せる | 実装が少ない | 画面を自前にする決定に反する | 不採用 |

## Design Decisions

### Decision: 認証をポートとアダプタで包み、ローカルは代替実装にする
- **Context**: structure.md の方針(外部サービスは薄いアダプタ、テストで差し替え可能)。ローカルの Docker は AWS に接続しない(接続モード `local`)
- **Alternatives Considered**:
  1. Cognito の SDK を画面ルートから直接呼ぶ
  2. `AuthProvider` のインターフェースを定義し、Cognito 版とメモリ上の代替版を `ServiceDefinition` で切り替える
- **Selected Approach**: 2。ローカルは固定の確認コード(`000000`)で動く代替版を使い、AWS なしで全画面を確認できる
- **Rationale**: 基盤のサービス登録の仕組みにそのまま乗る。画面とゲートのテストが外部通信なしで書ける
- **Trade-offs**: 実装が 2 つになる。Cognito 版の差異は、アダプタの単体テストと実環境の確認で補う
- **Follow-up**: ローカル版はローカル接続でのみ解決される(基盤が prod でのローカル接続を禁止している)

### Decision: 全ルートの保護は、`createApp` が必須で受け取るゲートで行う
- **Context**: 要件 6.3、6.5。後続機能が追加するルートも、明示的に除外されない限り保護したい
- **Alternatives Considered**:
  1. 各機能モジュールが自分でミドルウェアを付ける(付け忘れが起きる)
  2. 認証モジュールが `modules` の先頭で `app.use('*')` する(基盤のルートは先に登録済みで漏れる)
  3. `createApp` が、ルート登録より前に、ゲートを必須の引数として取り付ける
- **Selected Approach**: 3。ゲートは「公開パスの許可リスト」以外をすべて拒否する(フェイルクローズ)
- **Rationale**: 登録順に依存せず、新しいルートはデフォルトで保護される
- **Trade-offs**: `createApp` のシグネチャが変わり、既存のテストが更新対象になる
- **Follow-up**: 公開パスの一覧はテストで固定し、変更は Revalidation Trigger とする

### Decision: 認証情報は HttpOnly Cookie の 3 つ(ID、アクセス、更新トークン)
- **Context**: 関数 URL が `AWS_IAM` のため、`Authorization` ヘッダーは SigV4 に使われ、アプリでは使えない
- **Selected Approach**: `hn_id`、`hn_at`、`hn_rt` を HttpOnly、SameSite=Lax、Path=/、Max-Age=1 日、AWS 接続では Secure で保存する。識別には署名検証済みの ID トークンを使う
- **Rationale**: JavaScript からトークンを読めず、CloudFront は Cookie を転送する設定(`ALL_VIEWER_EXCEPT_HOST_HEADER`)になっている
- **Trade-offs**: CSRF 対策が要る。POST は JSON のみ、かつ Origin の一致を要求して防ぐ
- **Follow-up**: 3 つの Cookie の合計サイズが上限に収まるかを実環境で確認する

### Decision: Google のクライアントシークレットは Secrets Manager に置く
- **Context**: steering はシークレットを Secrets Manager または SSM に置くと定めている。CDK の Google IdP はシークレットの値を必要とする
- **Selected Approach**: 運用者が `hanachan/<stage>/google-oauth`(JSON の `clientSecret`)を Secrets Manager に作り、CDK は動的参照(`SecretValue.secretsManager`)で渡す。クライアント ID は秘密ではないため CDK のコンテキスト(`googleClientId`)で渡す
- **Trade-offs**: デプロイ前の手作業が増える。リポジトリには値が入らない
- **Follow-up**: Cognito のドメインは `hanachan-<stage>-<account>` と決定的にし、Google 側の承認済みリダイレクト URI(`https://<domain>.auth.<region>.amazoncognito.com/oauth2/idpresponse`)を事前に登録できるようにする

### Decision: Pre sign-up トリガーの権限はユーザープールの ARN を直接参照しない
- **Context**: トリガーの Lambda が User Pool を、User Pool がトリガーの Lambda を参照すると循環する
- **Selected Approach**: 同じアカウントとリージョンの `userpool/*` に対し、必要な 5 つの操作だけを許可する
- **Trade-offs**: 同じアカウント内の他のユーザープールにも権限が及ぶが、現状は 1 つの環境に 1 つしかなく、操作も最小限にとどまる
- **Follow-up**: 他にユーザープールが増える場合は、タグ条件などで絞ることを再検討する

### Decision: 確認コードの入力に成功したら、そのままログインする
- **Context**: 一般的なサービスでは、確認後にそのままログインする体験が多く、パスワードの再入力は離脱の原因になる
- **Alternatives Considered**:
  1. 確認後はログイン画面へ戻す(Cognito の標準に近い)
  2. サインアップ画面で入力したパスワードをブラウザのメモリに保持し、確認コードの送信時に一緒に送って、確認後にサーバーがログインする
- **Selected Approach**: 2。サインアップ画面は入力と確認コードの 2 段階を 1 画面で切り替え、パスワードは JavaScript のメモリ上にだけ置く。保持できない場合(再読み込み、別の端末)は、確認後にログイン画面へ誘導する
- **Rationale**: 体験が良く、サーバーにパスワードを保存する必要がない。要件 1.2 と 1.8 に対応する
- **Trade-offs**: クライアントスクリプトの状態管理が増える。パスワードが確認の要求でもう一度サーバーへ送られる(TLS 上、処理中のみ)
- **Follow-up**: 確認後のログインの失敗が確認の成否に影響しないこと、パスワードがログに出ないことをテストで確認する

## Risks & Mitigations
- SES サンドボックスで宛先に届かない — `delivery_failed` を表示し、運用前提として README に手順を書く。実環境で確認する
- Cognito が未確認ユーザーのログインで `UserNotConfirmedException` を返すと、そのメールが登録済みと推測できる — 確認が必要な旨の案内に限定し、確認コードの再送へ誘導する。実環境で挙動を確認する
- 事前乗っ取り — 未確認のパスワードのプロファイルをトリガーで削除してから結び付ける
- ブラウザの JavaScript が無効だとフォームが動かない — 許容する。サイトの対象(ファン)で想定内と判断する
- トークンを含む Cookie が大きくなる — 3 つ合計の上限を実環境で確認する。超える場合は ID トークンのみに絞る
- Google 側の設定(OAuth 同意画面、プライバシーポリシーの URL)が未完了だとログインできない — README に手順を書き、運用前提とする

## References
- [Restrict access to an AWS Lambda function URL origin](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html) — POST/PUT のハッシュ要件
- [Linking federated users to an existing user profile](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-identity-federation-consolidate-users.html) — アカウント統合
- [AdminLinkProviderForUser](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminLinkProviderForUser.html) — 結び付けの API
- [aws-jwt-verify](https://github.com/awslabs/aws-jwt-verify) — Cognito のトークン検証
