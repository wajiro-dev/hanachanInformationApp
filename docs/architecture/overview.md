# 現在の AWS 構成(dev / ap-northeast-1、1 stage あたり)

draw.io 版(AWS 公式アイコン付き): [`current-architecture.drawio`](current-architecture.drawio)。基盤のみの初期版は [`platform-foundation.drawio`](platform-foundation.drawio)。

![現在の AWS 構成図](current-architecture.png)

(上の画像は draw.io 版から書き出したもの。構成を変えたら `.drawio` を更新して画像も書き出し直す)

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
  web -.->|未実装: AI チャット| bedrock["Bedrock"]
```

## 要点

- 入口は CloudFront のみ。Lambda 関数 URL は `AWS_IAM` で、CloudFront の OAC 署名だけを受け付ける。全ページログイン必須(認証ゲート)
- Web Lambda は DynamoDB を**読み取りのみ**。書き込みと公式サイトへのアクセスは Collector Lambda だけが行う
- Collector は SSM の `feed/auto-fetch-enabled` が `true` のときだけ公式サイトへアクセスする(既定は無効)。権限は `feed/*` の `ssm:GetParameter` と Feed テーブルの読み書きのみ
- デプロイ順は Foundation → Auth / Feed(Feed は Foundation の実行ロールを参照。Auth は Foundation の CloudFront ドメインを参照)
- SES(新着通知)と Bedrock(AI チャット)は後続仕様で未実装。ローカルは `docker compose up` で同じイメージが AWS に接続せず動く
