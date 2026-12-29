# hanachanInformationApp

=LOVE 大場花菜さんの情報をまとめる非公式ファンサイト。このリポジトリは基盤(platform-foundation)として、TypeScript の Web アプリ(Hono)を Docker イメージにまとめ、ローカルの Docker と AWS(Lambda コンテナ + CloudFront)で同じイメージを動かす土台を提供する。

## 前提ツール

- Node.js 24(`.nvmrc` に固定。`nvm use` などで切り替える)
- Docker
- AWS CLI(デプロイするとき)。認証済みのプロファイルが必要
- AWS CDK は `npm install` で入る(`npx cdk ...`)

## 開発

```bash
nvm use            # Node 24 に切り替える
npm install        # ルートで実行する(app と infra の依存が入る)
npm run check      # 型検査 + 静的検査 + テストをまとめて実行
```

| コマンド               | 内容                                                        |
| ---------------------- | ----------------------------------------------------------- |
| `npm run typecheck`    | 全パッケージの型検査(tsc)                                   |
| `npm run lint`         | ESLint と Prettier の検査                                   |
| `npm run format`       | Prettier で整形                                             |
| `npm test`             | vitest による単体・結合テスト(app)とテンプレート検証(infra) |
| `npm run build -w app` | app を `app/dist` へビルド                                  |

コードの構成:

- `app/` — Web アプリ(`src/server.ts` がエントリ、`src/app.ts` が組み立て)
- `infra/` — AWS CDK(`lib/foundation-stack.ts`、`lib/stage.ts`)
- `scripts/` — 疎通確認スクリプト

## ローカル起動

```bash
docker compose up --build
```

<http://localhost:8080/> を開くとログイン画面へ誘導される(全ページがログイン必須。`/healthz` と認証の画面だけ認証なしで開ける)。ローカルでは接続モードが `local` で、AWS には接続しない。認証のローカルでの動かし方は「認証(Cognito)」を参照。ビルドしたイメージの疎通確認は次のコマンドで行う。

```bash
scripts/docker-smoke.sh
```

## 環境変数

見本は `.env.example`。値の読み取りは `app/src/config/load-config.ts` だけが行う。

| 名前                       | 必須             | 既定   | 説明                                                            |
| -------------------------- | ---------------- | ------ | --------------------------------------------------------------- |
| `APP_STAGE`                | 必須             | なし   | 環境名。`dev` または `prod`                                     |
| `CONNECTION_MODE`          | 必須             | なし   | 接続モード。`local`(ローカル代替)または `aws`                   |
| `PORT`                     | 任意             | `8080` | 待ち受けポート                                                  |
| `LOG_LEVEL`                | 任意             | `info` | `debug` / `info` / `warn` / `error`                             |
| `AWS_REGION`               | `aws` のとき必須 | なし   | Lambda が自動で設定する                                         |
| `SECRETS_PARAMETER_PREFIX` | `aws` のとき必須 | なし   | SSM パラメータのプレフィックス(例: `/hanachan/dev/`)            |
| `FEED_TABLE_NAME`          | `aws` のとき必須 | なし   | 取得結果を保存する DynamoDB テーブル名                          |
| `NOTIFICATION_TABLE_NAME`  | `aws` のとき必須 | なし   | 通知の購読情報と配信記録を保存する DynamoDB テーブル名          |
| `SECRET_<NAME>`            | 任意             | なし   | ローカルの秘密情報。名前 `api-key` は `SECRET_API_KEY` から読む |

不足や不正な値があると、起動時に全件を標準エラーへ出力して終了コード 1 で終了する。`APP_STAGE=prod` と `CONNECTION_MODE=local` の組み合わせは禁止。

## AWS 構成

構成図: [`docs/architecture/platform-foundation.drawio`](docs/architecture/platform-foundation.drawio)(draw.io で開ける)
現在の構成: [`docs/architecture/overview.md`](docs/architecture/overview.md)(画像と Mermaid)、[`current-architecture.png`](docs/architecture/current-architecture.png)、[`docs/architecture/current-architecture.drawio`](docs/architecture/current-architecture.drawio)

新着情報(info-feed)の運用手順(有効化・無効化、取得間隔、ログ): [`docs/feed/operations.md`](docs/feed/operations.md)。自動取得は既定で無効

新着通知(new-post-notification)の運用手順(送信開始前の確認事項、有効化・無効化、ログ): [`docs/notification/operations.md`](docs/notification/operations.md)。通知は既定で無効

AI チャット(ai-chatbot)の公開前の確認事項、運営者設定(`chat/enabled`、`chat/limits`)、利用ログの集計、最悪費用の試算、評価シナリオ: [`docs/chatbot/operations.md`](docs/chatbot/operations.md)。チャットは既定で無効

独自ドメイン(custom-domain)の切り替え手順(二段階のデプロイ、DKIM/SPF/DMARC の確認、戻し方): [`docs/domain/operations.md`](docs/domain/operations.md)。独自ドメインは任意で、指定しなければ標準 URL で動く

```
ブラウザ ── CloudFront(HTTPS、OAC) ── Lambda 関数 URL(AWS_IAM) ── Lambda(コンテナ + Lambda Web Adapter)
                                                                    └─ SSM Parameter Store(秘密情報)
```

- 基盤スタック(`HanachanFoundation-<stage>`)で、関数、関数 URL、CloudFront、ロググループ(保持 30 日)、実行ロールを作る
- 認証スタック(`HanachanAuth-<stage>`)で、Cognito のユーザープール、アプリクライアント、ドメイン、Google の外部 IdP、Pre sign-up トリガーを作る(詳細は「認証(Cognito)」)
- 関数 URL は `AWS_IAM` で、CloudFront の OAC からだけ呼べる。HTTP は HTTPS へリダイレクトされる
- チャットスタック(`HanachanChat-<stage>`)で、利用カウンターの DynamoDB テーブル(`hanachan-<stage>-chat`)、Bedrock のガードレール、SSM の `chat/runtime` を作り、Web ロールに Bedrock の呼び出しと `ApplyGuardrail` の権限を付ける。モデルは日本の推論プロファイル。関数 URL は回答の逐次表示のため `RESPONSE_STREAM`。有効化は SSM の `chat/enabled`(既定: 無効)
- 実行ロールはログ出力と `/hanachan/<stage>/*` の SSM 読み取りだけ
- 常時課金されるリソース(ALB、NAT ゲートウェイ、プロビジョニング済み同時実行)は作らない

## ブートストラップとデプロイ

環境名は `-c stage=dev|prod` で必ず指定する(未指定はエラー)。

```bash
# 初回のみ(アカウントとリージョンごと)。デプロイの前提
cd infra && npx cdk bootstrap aws://<ACCOUNT_ID>/<REGION> -c stage=dev

# デプロイ(差分だけが反映される。失敗時は CloudFormation が自動でロールバックする)
# 認証スタックは Google のクライアント ID が必須。事前準備は「認証(Cognito)」を参照
cd infra
npx cdk deploy --all -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com
```

デプロイすると出力 `SiteUrl` に公開 URL(`https://<distribution>.cloudfront.net`)が表示される。デプロイ後の確認:

```bash
scripts/deploy-smoke.sh https://<distribution>.cloudfront.net
```

HTTPS の応答、HTTP から HTTPS へのリダイレクト、未ログインのページ要求がログイン画面へ誘導されること、非ページ要求が 401 になること、公開ページの到達、本文ハッシュ付きの POST の到達(認証 API の応答で判定)、通常時の応答時間(目安 3 秒以内)を確認する。最初のリクエストの時間はコールドスタートを含む。

## 削除

```bash
cd infra
npx cdk destroy -c stage=dev
```

`dev` のロググループは削除される。`prod` はスタックの削除保護が有効で、ロググループも保持される(削除するには保護の解除と手動削除が必要)。

## 秘密情報(SSM)の登録

AWS 上の秘密情報は SSM Parameter Store の SecureString から実行時に取得する。値の登録は運用者が行い、リポジトリやイメージには入れない。

```bash
aws ssm put-parameter --name /hanachan/dev/<name> --type SecureString --value '<value>'
```

アプリは `SecretProvider.getSecret('<name>')` で取得する。ローカルでは環境変数 `SECRET_<NAME>` から読む。

## 認証(Cognito)

ログインは、メールアドレスとパスワード、または Google アカウントの 2 つだけ。2 段階認証(TOTP)は扱わない。ログイン状態は最長 1 日保持される。画面(`/login`、`/signup`、`/signup/confirm`、`/forgot-password`、`/reset-password`、`/privacy`)は本アプリの自前画面で、Cognito の標準ログイン画面は使わない。

### ローカルでの動かし方

`docker compose up --build` で起動し、<http://localhost:8080/> を開く。AWS には接続せず、ユーザーと認証状態はメモリ上に持つ(再起動で消える)。

- 新規登録の確認コードと、パスワード再設定コードは、固定値 `000000`
- 新規登録は、確認コードの入力に成功するとパスワードの再入力なしでログインできる
- 「Google でログイン」は外部へ出ず、`local-google@example.com` のユーザーでログインする
- `CONNECTION_MODE=local` でだけ使える(`prod` では使えない)

### AWS で使うための事前準備(デプロイ前の運用者作業)

1. **Google の OAuth クライアントを作る**: Google Cloud Console で「ウェブ アプリケーション」の OAuth クライアントを作成し、承認済みのリダイレクト URI に `https://hanachan-<stage>-<ACCOUNT_ID>.auth.<REGION>.amazoncognito.com/oauth2/idpresponse` を登録する(ドメインの接頭辞は環境名とアカウント ID で決まる)。OAuth 同意画面には、プライバシーポリシーの URL として `https://<CloudFront のドメイン>/privacy` を登録する(CloudFront のドメインは基盤のデプロイ後に分かる。独自ドメインの導入時に見直す)
2. **クライアントシークレットを Secrets Manager に登録する**(リポジトリには入れない)

   ```bash
   aws secretsmanager create-secret --name hanachan/<stage>/google-oauth --secret-string '{"clientSecret":"<secret>"}'
   ```

3. **認証メールの送信元を用意する**: SES で送信元のメールアドレスまたはドメインを検証し、`-c sesFromEmail=<address>`(必要なら `-c sesRegion=<region>`)で指定する。指定しない場合は Cognito 既定の送信になり、1 日の送信数の上限が小さい(dev 用)
   - **SES のサンドボックス**: 初期状態では、検証済みの宛先にしか届かない。それ以外の宛先へのメールは送信に失敗し、利用者には「メールを送信できませんでした」と表示される(成功は装わない)。本番で一般の利用者へ送るには、SES の本番アクセスを申請する
4. **プライバシーポリシーの本文を確認する**: `/privacy` の本文は最小の文面。公開前に運営者が確認し、お問い合わせ先を記載する

### デプロイ

```bash
cd infra
npx cdk deploy --all -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com \
  [-c sesFromEmail=no-reply@example.com] [-c sesRegion=ap-northeast-1]
```

基盤(`HanachanFoundation-<stage>`)が先、認証(`HanachanAuth-<stage>`)が後になる(認証が基盤の CloudFront のドメインを参照する一方向)。`googleClientId` を指定しないと synth がエラーになる。認証スタックは、アプリが実行時に読む設定を SSM パラメータ `/hanachan/<stage>/auth/config` に書く。

### 運用上の注意

- `/auth/` 配下は認証の API 用に予約されていて、認証なしで開く。保護すべきルートはこの下に作らない
- 認証なしで開けるパスの許可リストは `app/src/auth/gate.ts` の `PUBLIC_PATHS` で、変更は後続機能への影響が大きい(`createApp` が `gate` を必須で受け取り、許可リスト以外はすべてログインが必要)
- パスワード、確認コード、トークン、メールアドレスはログに出さない
- デプロイ後に、実環境で次の挙動を確認する: サインアップから確認コード入力までの一連(`scripts/deploy-smoke.sh` の後)、SES サンドボックスで未検証の宛先へ送ったときの応答、未確認ユーザーのログイン時の応答、Google とパスワードのアカウントの統合(`sub` が同じになること)、Google の `email_verified` の対応付け、認証 Cookie の合計サイズ

## 費用の目安

小規模な利用(月に数千リクエスト程度)で、月額は数ドル以内の見込み。Lambda、CloudFront、SSM の標準パラメータは無料枠または従量で、ほぼ 0 円。常時かかるのは次の少額のみ。

- ECR(CDK のアセットリポジトリ): イメージの保管量に応じて 1GB あたり月 0.1 ドル程度
- CloudWatch Logs: 保管量と取り込み量に応じた少額
- ブートストラップのバケット(S3): 少額

実際の請求は AWS の料金ページと請求画面で確認する。

## 後続仕様への制約

- **POST / PUT の本文ハッシュ**: CloudFront の OAC で関数 URL に接続するため、本文を持つリクエストには `x-amz-content-sha256`(本文の SHA-256)が必要。ブラウザからのフォーム送信などを設計するときは、クライアント側でハッシュを付ける必要がある。`scripts/deploy-smoke.sh` が到達を確認する
- **接続モードの規則**: 外部サービスは `ServiceDefinition`(`createLocal` / `createAws`)で登録し、モードの判断は `ServiceRegistry` だけが行う。`local` では AWS 用の生成を呼ばない。本番(`prod`)では `local` を使えない
- **機能の追加**: `FeatureModule` を `app/src/server.ts` の `modules` に渡すだけで経路を追加できる。基盤の経路(`/`、`/healthz`)は上書きできない。追加した経路は、公開パスの許可リストに無い限り、自動でログイン必須になる。ログイン中のユーザーは `app/src/auth/index.ts` の `getCurrentUser(c)` で取得する
- **ヘルスチェック**: `/healthz` は外部サービスに接続せず、認証の対象外(認証を導入した後も変わらない)
