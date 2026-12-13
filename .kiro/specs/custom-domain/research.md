# Research & Design Decisions

## Summary
- **Feature**: custom-domain
- **Discovery Scope**: Extension(既存の CDK スタックと Web の URL・送信元の拡張)。外部仕様(CloudFront の別名と ACM、SES のドメイン認証、CloudFront Functions)は、CDK のライブラリの型定義とこれまでの運用で確認した
- **Key Findings**:
  - 迷惑メールの原因は、送信元が Gmail のアドレスで、SES が DKIM 署名できない(`DkimAttributes.Status = NOT_STARTED`)こと。Gmail の DMARC は `p=none; sp=quarantine` で、From ドメインと署名・SPF のドメインが揃わないメールは受信側で不利になる。自分のドメインを SES で認証して、From・DKIM・MAIL FROM を揃えるのが根本対策
  - CloudFront に別名と証明書を付けても、標準のドメイン(`dxxxx.cloudfront.net`)は常に到達できる。このため旧 URL のリダイレクトは、CloudFront Functions(viewer-request)で「Host が新ホスト名でなければリダイレクト」と書ける。新ホスト名は合成時に分かるので、ディストリビューション自身のドメイン(循環参照)を使わずに済む
  - Google の承認済みリダイレクト URI は Cognito のドメイン(`<prefix>.auth.<region>.amazoncognito.com/oauth2/idpresponse`)で、サイトのドメインではない。サイトのドメインを変えても Google 側の設定は変更不要。変えるのは Cognito のアプリクライアントのコールバック・ログアウト URL と、`auth/config`(SSM)の `redirectUri` / `logoutUri` だけ
  - アプリのコードは、Host を見ずに `auth/config` の `redirectUri` から許可する Origin を導く(`auth/index.ts`)。OriginRequestPolicy は Host ヘッダーを転送しない(`ALL_VIEWER_EXCEPT_HOST_HEADER`)。このためアプリのコードの変更は不要
  - 既存スタックはすべて環境非依存(リージョンが未解決)。CloudFront 用の ACM 証明書は us-east-1 でしか作れず、別リージョンのスタックから参照するには CDK の `crossRegionReferences` が必要で、両スタックに具体的な env が要る。独自ドメインを使うときだけ、全スタックに `CDK_DEFAULT_ACCOUNT` / `CDK_DEFAULT_REGION` の env を与える
  - Cognito が SES で送るときは、SES のサンドボックスの制限が掛かる(検証済みの宛先にしか届かない)。認証メールの切り替えは、本番アクセスの承認までは、新規ユーザーの確認コードが届かなくなる副作用がある
  - この AWS アカウントには、別用途の Route 53 ホストゾーン(`wajirodevapp.click.`)が既にある。本仕様はホストゾーンを触らず、運営者が指定した ID のゾーンにレコードを追加するだけにする(要件 6.3、6.4)

## Research Log

### 迷惑メールの原因と対策
- **Context**: テスト送信が Gmail の迷惑メールに入った
- **Sources Consulted**: SES の `get-email-identity`(DKIM 未開始)、`dig _dmarc.gmail.com`、SES 認証の公式ドキュメント(Easy DKIM、カスタム MAIL FROM)
- **Findings**:
  - メールアドレス ID では DKIM が使えない。ドメイン ID なら Easy DKIM(CNAME 3 つ)で From ドメインに揃った署名ができる
  - カスタム MAIL FROM(`mail.<host>`)に MX と SPF の TXT を置くと、SPF も From ドメインに揃う
  - DMARC は From ドメインと、DKIM の `d=` または MAIL FROM のドメインが揃えば通る(両方揃えるのが堅い)
- **Implications**: 送信ドメインは stage ごとのホスト名(`app.example.com` / `dev.example.com`)にし、そのドメイン ID に DKIM、MAIL FROM、DMARC を付ける

### CloudFront の別名・証明書・リダイレクト
- **Context**: 要件 1、2、6
- **Findings**:
  - `Distribution` の `domainNames` と `certificate`(us-east-1 の ACM)で別名を付ける。DNS は Route 53 の A / AAAA のエイリアス
  - CloudFront Functions(JS 2.0 または 1.0)の viewer-request で、`request.headers.host.value` と `request.querystring`、`request.uri` から `Location` を組み立てて 301 / 308 を返せる。関数はキャッシュの前で動き、オリジンの Lambda に届かない(ログにも出ない)
  - リダイレクト対象の判断に Host を使えば、新ホスト名に到達したリクエストでは何もしない(往復しない。要件 2.5)
- **Implications**: 関数のコードは合成時にホスト名を埋め込んで生成する。単体テストでは、生成コードを評価して入出力を検証する

### Cognito と SES
- **Findings**: `UserPoolEmail.withSES({ fromEmail, fromName, sesRegion, sesVerifiedDomain })`。`sesVerifiedDomain` にドメインを渡すと、ドメイン ID の ARN で送信を許可する。現行の AuthStack は、`sesFromEmail` を渡したときだけ SES を使う
- **Implications**: AuthStack に `sesVerifiedDomain` の引数を足し、送信元の切り替え時に `fromEmail = noreply@<host>` と `sesVerifiedDomain = <host>` を渡す

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A: 1 スタックにすべて | Foundation にドメイン関連をすべて入れる | 部品が少ない | 既存の基盤スタックが肥大。ドメインなしの動作の保証が難しい | 不採用 |
| B: 証明書スタック + ドメインスタック + 既存スタックへの引数 | us-east-1 の証明書スタックと、レコード・SES の DomainStack を新設し、既存スタックは設定値だけ受け取る | 責任が分かれ、未設定なら既存スタックの出力が変わらない | env を具体化する必要。スタックが 2 つ増える | 採用 |
| C: 証明書とホストゾーンを手作業 | ARN をコンテキストで渡す | CDK 側が単純 | 手順が増え、再現性が低い(要件 6 に反する) | 不採用 |

## Design Decisions

### Decision: 独自ドメインを使うときだけ、全スタックに具体的な env を与える
- **Context**: us-east-1 の証明書を、別リージョンの Foundation が使う
- **Alternatives Considered**:
  1. 証明書スタックだけ env を持ち、ARN をコンテキストで手渡す(二段階のデプロイ)
  2. 全スタックに env を与え、`crossRegionReferences` で受け渡す
- **Selected Approach**: 2。`domainName` が指定されたときだけ、`CDK_DEFAULT_ACCOUNT` / `CDK_DEFAULT_REGION` を全スタックに渡す。未指定なら従来どおり env なし
- **Rationale**: 運営者の手作業(ARN の転記)が要らず、`cdk deploy --all` で完結する。`sesRegion` とスタックのリージョンの検査も、環境変数が分からなくても実行できる
- **Trade-offs**: 環境変数が未定義だと合成できない(エラーで中止)。クロスリージョン参照はカスタムリソースを使うため、証明書スタックの削除順序に注意が要る
- **Follow-up**: `CDK_DEFAULT_*` が未設定のときの明確なエラーを実装する

### Decision: 送信元の切り替えは別のフラグ(`domainSender`)で二段階にする
- **Context**: ドメイン ID の作成直後は、DNS の反映待ちで未検証。その間に送信元を切り替えると、通知が `MessageRejected`(恒久的な失敗)になる
- **Selected Approach**: 1 回目のデプロイでドメインと SES の認証を作り、DKIM と MAIL FROM の認証完了を確認してから、`-c domainSender=true` で 2 回目のデプロイをする。切り替えを外せば従来の送信元に戻せる
- **Trade-offs**: デプロイが 2 回になるが、通知の欠落を避けられる

### Decision: リダイレクトは CloudFront Functions
- **Alternatives Considered**: (1) Lambda 側のアプリで Host を見てリダイレクト(アプリが Host を見ない設計に反する。OAC 経由で Host も変わる)。(2) 2 つ目のディストリビューション(費用と管理が増える)
- **Selected Approach**: 既存のディストリビューションの viewer-request に関数を付ける
- **Trade-offs**: 関数のコードが 1 つ増える。新ホスト名を埋め込むため、ホスト名を変えると関数が更新される

## Risks & Mitigations
- 証明書の DNS 検証が遅れてデプロイが長引く — ホストゾーンの委任が済んでいることを事前確認として手順に書く(`dig NS`)
- 送信元の切り替え後も迷惑メールになる — DKIM/SPF/DMARC の通過をテストメールのヘッダーで確認する手順を書く。新規ドメインは送信実績が無いため、数日は受信側の学習待ちになりうることを書く
- Cognito の認証メールがサンドボックスで届かなくなる — 手順で明示し、本番アクセスの承認後に切り替える運用を推奨する
- 旧 URL のセッションが切れる — 手順で周知する(要件 3.4、7.5)
- ホストゾーンの取り違え — 指定した ID のゾーン名が `domainName` と一致することを合成時に検証する

## References
- [Amazon SES: Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html) — ドメイン ID の DKIM
- [Amazon SES: カスタム MAIL FROM ドメイン](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html) — SPF の整合
- [CloudFront Functions のイベント構造](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html) — viewer-request のリダイレクト
- [CloudFront の別名と ACM 証明書の要件](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-requirements.html) — 証明書は us-east-1
