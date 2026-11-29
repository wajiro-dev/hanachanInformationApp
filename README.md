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

<http://localhost:8080/> がトップページ、`/healthz` がヘルスチェック。ローカルでは接続モードが `local` で、AWS には接続しない。ビルドしたイメージの疎通確認は次のコマンドで行う。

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
| `SECRET_<NAME>`            | 任意             | なし   | ローカルの秘密情報。名前 `api-key` は `SECRET_API_KEY` から読む |

不足や不正な値があると、起動時に全件を標準エラーへ出力して終了コード 1 で終了する。`APP_STAGE=prod` と `CONNECTION_MODE=local` の組み合わせは禁止。

## AWS 構成

構成図: [`docs/architecture/platform-foundation.drawio`](docs/architecture/platform-foundation.drawio)(draw.io で開ける)

```
ブラウザ ── CloudFront(HTTPS、OAC) ── Lambda 関数 URL(AWS_IAM) ── Lambda(コンテナ + Lambda Web Adapter)
                                                                    └─ SSM Parameter Store(秘密情報)
```

- 1スタック(`HanachanFoundation-<stage>`)で、関数、関数 URL、CloudFront、ロググループ(保持 30 日)、実行ロールを作る
- 関数 URL は `AWS_IAM` で、CloudFront の OAC からだけ呼べる。HTTP は HTTPS へリダイレクトされる
- 実行ロールはログ出力と `/hanachan/<stage>/*` の SSM 読み取りだけ
- 常時課金されるリソース(ALB、NAT ゲートウェイ、プロビジョニング済み同時実行)は作らない

## ブートストラップとデプロイ

環境名は `-c stage=dev|prod` で必ず指定する(未指定はエラー)。

```bash
# 初回のみ(アカウントとリージョンごと)。デプロイの前提
cd infra && npx cdk bootstrap aws://<ACCOUNT_ID>/<REGION> -c stage=dev

# デプロイ(差分だけが反映される。失敗時は CloudFormation が自動でロールバックする)
cd infra
npx cdk deploy -c stage=dev
```

デプロイすると出力 `SiteUrl` に公開 URL(`https://<distribution>.cloudfront.net`)が表示される。デプロイ後の確認:

```bash
scripts/deploy-smoke.sh https://<distribution>.cloudfront.net
```

HTTPS の応答、HTTP から HTTPS へのリダイレクト、本文ハッシュ付きの POST の到達、通常時の応答時間(目安 3 秒以内)を確認する。最初のリクエストの時間はコールドスタートを含む。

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

## 費用の目安

小規模な利用(月に数千リクエスト程度)で、月額は数ドル以内の見込み。Lambda、CloudFront、SSM の標準パラメータは無料枠または従量で、ほぼ 0 円。常時かかるのは次の少額のみ。

- ECR(CDK のアセットリポジトリ): イメージの保管量に応じて 1GB あたり月 0.1 ドル程度
- CloudWatch Logs: 保管量と取り込み量に応じた少額
- ブートストラップのバケット(S3): 少額

実際の請求は AWS の料金ページと請求画面で確認する。

## 後続仕様への制約

- **POST / PUT の本文ハッシュ**: CloudFront の OAC で関数 URL に接続するため、本文を持つリクエストには `x-amz-content-sha256`(本文の SHA-256)が必要。ブラウザからのフォーム送信などを設計するときは、クライアント側でハッシュを付ける必要がある。`scripts/deploy-smoke.sh` が到達を確認する
- **接続モードの規則**: 外部サービスは `ServiceDefinition`(`createLocal` / `createAws`)で登録し、モードの判断は `ServiceRegistry` だけが行う。`local` では AWS 用の生成を呼ばない。本番(`prod`)では `local` を使えない
- **機能の追加**: `FeatureModule` を `app/src/server.ts` の `modules` に渡すだけで経路を追加できる。基盤の経路(`/`、`/healthz`)は上書きできない
- **ヘルスチェック**: `/healthz` は外部サービスに接続しない。認証を導入する仕様でも、この経路は認証の対象外にする
