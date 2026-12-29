# 現在の AWS 構成(dev / ap-northeast-1、1 stage あたり)

draw.io 版(AWS 公式アイコン付き): [`current-architecture.drawio`](current-architecture.drawio)。基盤のみの初期版は [`platform-foundation.drawio`](platform-foundation.drawio)。

![現在の AWS 構成図](current-architecture.png)

(上の画像は draw.io 版から書き出したもの。構成を変えたら `.drawio` を更新して画像も書き出し直す。**AI チャット(`HanachanChat`)を追加した `.drawio` に対して、画像はまだ書き出し直していない**ため、チャットは画像に含まれない。draw.io で `.drawio` を開き、PNG として書き出して上書きする)

Mermaid 版:

```mermaid
flowchart LR
  user["利用者(ブラウザ)"] -->|HTTPS| cf

  subgraph aws["AWS Cloud"]
    subgraph foundation["HanachanFoundation-stage(基盤)"]
      cf["CloudFront"] -->|OAC 署名| url["Lambda 関数 URL (AWS_IAM)"]
      url --> web["Web Lambda (コンテナ)<br/>Hono + Lambda Web Adapter<br/>/ → /news, /news, /schedule, /auth/*"]
      ecr["ECR (CDK アセット)"] -.-> web
    end

    subgraph auth["HanachanAuth-stage(認証)"]
      cognito["Cognito ユーザープール<br/>+ クライアント + ドメイン"]
      gidp["Google IdP"]
      pre["PreSignUp Lambda"]
      cfg["SSM auth/config"]
      secret["Secrets Manager<br/>google-oauth"]
      cognito --- gidp
      cognito -->|トリガー| pre
      secret -.->|デプロイ時| gidp
    end

    subgraph feed["HanachanFeed-stage(新着情報)"]
      rule["EventBridge<br/>rate(6〜24 時間)"] --> col["Collector Lambda<br/>間隔保護 → robots.txt → 取得 → 解析 → 絞り込み → 保存"]
      col -->|読み書き| ddb[("DynamoDB hanachan-stage-feed<br/>項目(TTL 30 日) / META")]
      col -->|GetParameter feed/*| flags["SSM feed/auto-fetch-enabled(既定: 無効)<br/>feed/contact"]
    end

    subgraph notification["HanachanNotification-stage(通知)"]
      nrule["EventBridge<br/>cron(0 22 * * ? *)<br/>(毎朝 7 時 JST に 1 回)"] --> det["Detector Lambda<br/>検知 → 期限切れ処理 → 送信(間隔・上限・再試行)"]
      det -->|読み書き| ntab[("DynamoDB hanachan-stage-notification<br/>購読情報 / 検知記録(TTL 90 日) / 配信記録(TTL 90 日)<br/>GSI pending-index")]
      det -->|GetParameter notification/*| nflags["SSM notification/enabled(既定: 無効)<br/>notification/contact<br/>notification/unsubscribe-secret"]
      cset["SES 設定セット<br/>(バウンス・苦情をイベント送信)"] -->|aws.ses イベント| brule["EventBridge ルール<br/>Email Bounced / Complaint Received"]
      brule --> evt["Delivery events Lambda<br/>宛先不達の反映(UpdateItem のみ)"]
      evt -->|配信可否を更新| ntab
    end

    subgraph domainstack["HanachanDomainCert-stage(us-east-1)/ HanachanDomain-stage(独自ドメイン。任意)"]
      acm["ACM 証明書(DNS 検証)"] -->|別名・証明書| cf
      r53["Route 53 既存ホストゾーン<br/>A・AAAA / DKIM / MX・SPF / DMARC"] -->|エイリアス| cf
      cff["CloudFront Function<br/>旧 URL → 新ホスト名 301/308"] --> cf
      sesid["SES ドメイン ID<br/>DKIM / MAIL FROM / DMARC quarantine"] -.->|domainSender 時の送信元| ses
    end

    subgraph chat["HanachanChat-stage(AI チャット)"]
      ctab[("DynamoDB hanachan-stage-chat<br/>利用カウンターのみ(TTL)")]
      bdr["Bedrock 推論プロファイル<br/>jp.amazon.nova-2-lite(東京・大阪)"]
      grd["Bedrock Guardrails(Standard)<br/>ApplyGuardrail(apac プロファイル。APAC 6 リージョンへ振り分け)"]
      crt["SSM chat/runtime(インスタンスごとに保持)<br/>chat/enabled(既定: 無効)・chat/limits"]
    end

    logs["CloudWatch Logs(保持 30 日)"]
  end

  web -->|認証 API| cognito
  web -.->|設定の読取| cfg
  web -->|読み取りのみ| ddb
  gidp -->|OAuth| google["Google"]
  col -->|HTTPS GET(無効時はアクセスしない)| site["公式サイト equal-love.jp<br/>/news, /schedule, /robots.txt"]
  web -.-> logs
  col -.-> logs
  pre -.-> logs
  cognito -.->|認証メール(sesFromEmail 指定時)| ses["SES"]
  web -.->|未実装: 通知| ses
  web -->|UpdateItem のみ(上限の消費)| ctab
  web -->|InvokeModelWithResponseStream| bdr
  web -->|ApplyGuardrail| grd
  web -.->|GetParameter chat/*(enabled・limits は 60 秒キャッシュ)| crt
```

## 要点

- 入口は CloudFront のみ。Lambda 関数 URL は `AWS_IAM` で、CloudFront の OAC 署名だけを受け付ける。全ページログイン必須(認証ゲート)
- Web Lambda は DynamoDB を**読み取りのみ**。書き込みと公式サイトへのアクセスは Collector Lambda だけが行う
- Collector は SSM の `feed/auto-fetch-enabled` が `true` のときだけ公式サイトへアクセスする(既定は無効)。権限は `feed/*` の `ssm:GetParameter` と Feed テーブルの読み書きのみ
- デプロイ順は Foundation → Auth / Feed → Notification(Feed は Foundation の実行ロールを参照。Auth は Foundation の CloudFront ドメインを参照。Notification は Foundation の実行ロールと CloudFront ドメイン、Feed のテーブルを参照)
- 新着通知は、定期ジョブ(Detector Lambda)が毎朝日本時間 7 時に 1 回、feed テーブルの**読み取りのみ**で新着を検知し、SES で送る。通知テーブルへの書き込みと SES の送信は Detector だけが行う。通知は SSM の `notification/enabled` が `true` のときだけ動く(既定は無効)。権限は `notification/*` の `ssm:GetParameter`、通知テーブルの読み書き、送信元アドレス条件付きの `ses:SendEmail` のみ
- Web Lambda が通知テーブルで使えるのは、パーティションキーが購読情報(`SUBSCRIBER`)の項目への `GetItem` / `PutItem` / `UpdateItem` だけ。検知記録と配信記録には触れない
- SES 設定セットのイベント送信先(既定のイベントバス)から、恒久的なバウンスと苦情を Delivery events Lambda が受け、該当ユーザーを宛先不達にして以降の送信を止める
- デプロイ順は Foundation → Feed → Notification。送信元アドレス(`sesFromEmail`)を指定しないと、通知スタックはテーブルだけを作る。詳細は [`docs/notification/operations.md`](../notification/operations.md)
- 独自ドメインは任意(CDK コンテキスト `domainName` と `hostedZoneId`)。指定すると、stage ごとのホスト名(prod は `app.`、dev は `dev.`)で Web を公開し、旧 URL(cloudfront.net)は CloudFront の関数で新 URL へリダイレクトする。SES のドメイン ID(DKIM、MAIL FROM、DMARC)を作り、`domainSender=true` で通知と認証メールの送信元を `noreply@<ホスト名>` に切り替える二段階の運用。詳細は [`docs/domain/operations.md`](../domain/operations.md)
- AI チャット(`HanachanChat-<stage>`)は基盤の実行ロールにだけ依存する(Chat → Foundation の一方向)。Web Lambda は、チャットのテーブルへの `UpdateItem`(利用回数の消費)、日本の推論プロファイルと東京・大阪の同一モデルの呼び出し、このガードレールとガードレールのプロファイルへの `ApplyGuardrail` だけを許可される。会話は保存しない。SSM の `chat/enabled` が `true` のときだけ動く(既定は無効)。回答の逐次表示のため、関数 URL の呼び出しモードは `RESPONSE_STREAM`。公開前の確認と運用は [`docs/chatbot/operations.md`](../chatbot/operations.md)
- ローカルは `docker compose up` で同じイメージが AWS に接続せず動く(チャットは固定応答のモデル)
