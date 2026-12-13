# Brief: custom-domain

## Problem
運営者(個人)が、通知メールの送信元と Web の公開 URL を、自分の独自ドメインで運用できない。送信元が Gmail のアドレスのため、SES が DKIM 署名できず、通知メールが受信側で迷惑メールに振り分けられる。Web も CloudFront の標準 URL(`dxxxx.cloudfront.net`)のままで、信頼感が低く、メール内のリンクも不自然。

## Current State
- Web は CloudFront 標準 URL のみ。Cognito の認証メールは Cognito 標準の送信元(`COGNITO_DEFAULT`)
- 通知メールの送信元は SES で検証済みの個人 Gmail アドレス(DKIM は未設定)
- 独自ドメインは未取得(Route 53 で取得する予定)。ステージは dev と prod

## Desired Outcome
- stage ごとのサブドメイン(prod と dev)で Web を HTTPS 公開する。旧 CloudFront URL へのアクセスは新 URL へリダイレクトする
- 同じサブドメインを SES のドメイン認証(DKIM、MAIL FROM による SPF、DMARC は最初から quarantine)にして、通知メールと認証メールを `noreply@<サブドメイン>` から送る
- ログイン、Google ログイン、通知メールの配信停止リンクが、新 URL で一貫して動く

## Approach
Route 53 のホストゾーンに、CloudFront の別名と ACM 証明書(us-east-1)、SES のドメイン ID と DNS レコード、旧 URL のリダイレクトを CDK で追加する。ドメイン名とホストゾーンは CDK コンテキストで指定し、未指定なら従来どおり(標準 URL)動く。送信元の切り替えは DNS 認証の完了を確認してから行う二段階にする。

## Scope
- **In**: Web の独自ドメイン公開、旧 URL のリダイレクト、Cognito のコールバック・ログアウト URL の追従、SES のドメイン認証と DNS レコード、通知メールと認証メールの送信元の切り替え、通知メール内リンクの URL、運営者向け手順
- **Out**: ドメインの取得(運営者が Route 53 で行う。費用が発生する)、SES の本番アクセス申請、Cognito のホスト UI ドメインの独自化、WAF、複数ドメインやエイリアスの同時公開

## Boundary Candidates
- ドメインと DNS(ホストゾーン、証明書、レコード)
- Web の公開入口(CloudFront の別名、旧 URL のリダイレクト)
- メールの送信ドメイン(SES のドメイン ID、DKIM、MAIL FROM、DMARC)
- 既存スタックへの URL・送信元の受け渡し

## Out of Boundary
- 通知の検知・送信ロジック(new-post-notification)、ログインの仕組み(auth-cognito)、情報の取得(info-feed)

## Upstream / Downstream
- **Upstream**: platform-foundation(CloudFront)、auth-cognito(Cognito のクライアント URL)、new-post-notification(送信元、リンクの URL)
- **Downstream**: ai-chatbot(公開 URL を使う場合のみ)

## Existing Spec Touchpoints
- **Extends**: platform-foundation(Distribution)、auth-cognito(AuthStack の URL とメール設定)、new-post-notification(NotificationStack の SITE_BASE_URL と送信元)
- **Adjacent**: new-post-notification の Revalidation Triggers(独自ドメインの導入)

## Constraints
- 通知メールが迷惑メールになる原因は送信元ドメインの認証不足。独自ドメインでの DKIM/SPF/DMARC 整合が必須
- CloudFront 用の ACM 証明書は us-east-1 に作る
- SES のサンドボックス中は、Cognito の認証メールも検証済み宛先にしか届かない(本番アクセス申請が前提)
- Google の承認済みリダイレクト URI は Cognito のドメイン(`amazoncognito.com`)宛てで、本仕様では変わらない
