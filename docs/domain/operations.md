# 独自ドメイン(custom-domain)運営者向けガイド

Web を stage ごとのサブドメインで公開し、同じドメインで SES の送信ドメイン認証(DKIM、MAIL FROM による SPF、DMARC)を行う手順。通知メールが迷惑メールに分類される原因(送信元が Gmail のアドレスで DKIM 署名ができない)を解消するための機能。**ドメインを指定しなければ、従来どおり CloudFront の標準 URL で動く。**

## 現在の状態(dev)

- `hanachan-info.com`(Route 53 で取得、ホストゾーン `Z03396403R99TC44CS32T`)。dev のホスト名は `dev.hanachan-info.com`
- 二段階の切り替えまで完了済み(`domainSender=true`)。DKIM と MAIL FROM は `SUCCESS`、証明書は発行済み、通知メールは受信箱に届くことを確認済み
- SES の本番アクセスは承認済み。認証メール(Cognito)も、検証済み以外のアドレスに届く
- prod は未構築(スタックなし)。構築時は、同じコンテキスト(`-c stage=prod`)で `app.hanachan-info.com` が使われる
- us-east-1 は CDK のブートストラップ済み(証明書スタックのため)

## 前提

- ドメインを Route 53 で取得し、公開ホストゾーンがある(ドメインの登録とゾーンの作成は自動で連携されるため、委任の手作業は不要)。確認: `aws route53 list-hosted-zones`
- ドメイン登録の確認メール(ICANN)のリンクを、登録から 15 日以内に開く(開かないとドメインが停止される)
- ホスト名の規則: prod は `app.<ドメイン>`、dev は `dev.<ドメイン>`。送信元は `noreply@<ホスト名>`、MAIL FROM は `mail.<ホスト名>`

## 設定値(CDK コンテキスト)

| コンテキスト | 必須 | 内容 |
| --- | --- | --- |
| `domainName` | 独自ドメインを使うとき | ホストゾーンのドメイン名(例: `hanachan-info.com`) |
| `hostedZoneId` | 同上 | Route 53 のホストゾーン ID(例: `Z03396403R99TC44CS32T`)。`domainName` と必ずセットで指定する |
| `domainSender` | 任意 | `true` で、通知メールと認証メールの送信元を `noreply@<ホスト名>` に切り替える。`domainName` が無いとエラー |
| `dmarcReportEmail` | 任意 | DMARC の集計レポートの宛先(`rua`)。**自分のドメインのアドレス**にする(外部のアドレスは受信側が送らないことがある) |

どちらか片方だけの指定、不正な値は、不正な項目の名前を示してデプロイが中止される。独自ドメインを指定するときは、AWS の認証情報とデフォルトリージョンが必要(`CDK_DEFAULT_ACCOUNT` と `CDK_DEFAULT_REGION` が使われる)。

## 切り替え手順(二段階)

認証の完了前に送信元を切り替えると、通知が `MessageRejected` で失われるため、2 回に分けてデプロイする。

### 1 回目: Web と DNS と認証を作る(送信元は従来のまま)

```bash
cd infra
npx cdk deploy --all -c stage=dev \
  -c googleClientId=<id>.apps.googleusercontent.com \
  -c sesFromEmail=<従来の送信元> \
  -c domainName=hanachan-info.com -c hostedZoneId=Z03396403R99TC44CS32T
```

- デプロイ順: 証明書(`HanachanDomainCert-<stage>`、us-east-1) → 基盤 → `HanachanDomain-<stage>` → 認証・新着情報・通知。証明書の DNS 検証が終わるまで数分〜数十分かかることがある
- 作られるもの: ACM 証明書、CloudFront の別名と旧 URL のリダイレクト関数、Web の A / AAAA、SES のドメイン ID、DKIM の CNAME ×3、MAIL FROM の MX と SPF、DMARC(`p=quarantine`)
- ログイン後・ログアウト後の戻り先、Cognito のコールバック、通知メール内のリンクは、この時点で新ホスト名になる
- **旧 URL のログイン状態は引き継がれない**(ホスト名が変わるため、新 URL であらためてログインする)

### 確認

```bash
# 証明書(us-east-1)が ISSUED か
aws acm list-certificates --region us-east-1 --query 'CertificateSummaryList[].[DomainName,Status]' --output text

# SES のドメイン認証: DKIM と MAIL FROM が SUCCESS か
aws sesv2 get-email-identity --email-identity dev.hanachan-info.com \
  --query '{dkim:DkimAttributes.Status,mailFrom:MailFromAttributes.MailFromDomainStatus}'

# DNS と DMARC
dig +short dev.hanachan-info.com
dig +short TXT _dmarc.dev.hanachan-info.com
dig +short MX mail.dev.hanachan-info.com

# 新 URL が到達でき、旧 URL(標準 URL)が新 URL へリダイレクトされるか
curl -sI https://dev.hanachan-info.com/healthz | head -1
curl -sI https://<ディストリビューション>.cloudfront.net/news | grep -iE '^(HTTP|location)'
```

DNS の反映には時間がかかることがある。DKIM が `PENDING` のままなら、数十分待ってから再確認する。

### 2 回目: 送信元を切り替える

DKIM と MAIL FROM が `SUCCESS` になってから、`-c domainSender=true` を足してデプロイする。通知と認証メールの送信元が `noreply@<ホスト名>` になる。

> **SES がサンドボックスの間は**(本番アクセス承認前や、新しいアカウント・リージョンの場合)、Cognito の認証メール(確認コード、パスワード再設定)が、SES で検証済みの宛先にしか届かなくなる。他のユーザーが新規登録・再設定を行う前に、SES の本番アクセスを申請して承認を受けてから切り替える。

### 切り替え後のテスト

自分宛て(SES で検証済みのアドレス)にテストメールを送り、受信箱への到達と認証の通過を確認する。

```bash
aws sesv2 send-email --from-email-address noreply@dev.hanachan-info.com \
  --destination ToAddresses=<自分のアドレス> \
  --content 'Simple={Subject={Data=test},Body={Text={Data=test}}}'
```

Gmail では、受信したメールの「メッセージのソースを表示」で、`SPF: PASS`、`DKIM: PASS`、`DMARC: PASS` を確認する。通知メールの配信停止リンクが新ホスト名で、確認画面からボタンで停止できることも確認する。新しいドメインは送信実績が無いため、数日は受信側の学習待ちになることがある(迷惑メールに入った場合は「迷惑メールではない」を押す)。

## 戻し方

- **送信元だけ戻す**: `domainSender` を外して再デプロイする。Web とドメイン認証はそのまま
- **標準 URL に戻す**: `domainName` と `hostedZoneId`(と `domainSender`)を外して再デプロイする。別名、リダイレクト関数、DNS レコード、SES のドメイン ID、(dev の)証明書が削除される。prod の証明書は保持される。ホストゾーンとドメインの登録は削除されない

## 注意

- 作成・変更するレコードは、ホスト名とその配下(`mail.<ホスト名>`、`_dmarc.<ホスト名>`、DKIM)だけ。ホストゾーンと既存のレコードは変更しない
- Google 側の承認済みリダイレクト URI は Cognito のドメイン宛てなので、変更は不要
- リダイレクトは CloudFront の関数で行われ、クエリ(配信停止のトークンを含む)はログに記録されない。CloudFront のアクセスログは有効にしない
- 関数のエラーと実行回数は、CloudWatch のメトリクスで確認できる(CloudFront → 関数)
