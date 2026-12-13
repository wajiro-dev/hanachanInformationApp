# Design Document

## Overview
**Purpose**: 運営者が、stage ごとのサブドメイン(prod と dev)で Web を HTTPS 公開し、同じドメインで SES の送信ドメイン認証(DKIM、MAIL FROM による SPF、DMARC)を行う。これにより、通知メールと認証メールが迷惑メールに分類されにくくなり、ログインとメール内リンクが新しい URL で一貫して動く。
**Users**: 運営者が CDK のコンテキストでドメインを指定してデプロイし、手順書に沿って確認・切り替え・戻しを行う。利用者は、新しい URL でこれまでと同じ操作をする。
**Impact**: 新しい 2 つのスタック(`DomainCertStack`、`DomainStack`)と、リダイレクト用の CloudFront Function を追加する。`FoundationStack`、`AuthStack`、`NotificationStack` は、ホスト名・証明書・送信元を引数で受け取る。**ドメインが未指定のときは、既存のテンプレートを変えない**。アプリのコードは変更しない。

### Goals
- stage ごとのホスト名での HTTPS 公開と、旧 URL(CloudFront 標準 URL)からのリダイレクト
- ドメイン ID の認証(DKIM、MAIL FROM、DMARC `p=quarantine`)を stage ごとに独立して作る
- 認証の完了を確認してから送信元を切り替える二段階の運用と、戻し方
- 未指定のときは既存の動作・既存テンプレートを変えない

### Non-Goals
- ドメインの取得、ホストゾーンの作成、SES の本番アクセス申請(運営者の作業)
- Cognito のホスト UI ドメインの独自化、WAF、複数ドメインの同時公開
- 通知の検知・送信ロジック、メール文面の変更

## Boundary Commitments

### This Spec Owns
- ドメイン設定の検証と、ホスト名・送信元アドレスの導出(`domain-config.ts`)
- CloudFront の別名と証明書の関連付け、旧 URL のリダイレクト関数
- ACM 証明書(us-east-1)、Web のホスト名の DNS レコード(A / AAAA)
- SES のドメイン ID、DKIM、MAIL FROM(MX と SPF)、DMARC の DNS レコード
- 他スタックへ渡す値の契約(`DomainConfig`)と、デプロイの順序・運営者向け手順

### Out of Boundary
- 通知メールの文面、検知、重複防止、配信停止の動作(new-post-notification)
- ログインの仕組み(auth-cognito)。本仕様は戻り先 URL と送信元の設定値を渡すだけ
- ホストゾーンの作成・変更、ドメインの取得、他用途のレコード
- Google 側の OAuth 設定(承認済みリダイレクト URI は Cognito のドメイン宛てで不変)

### Allowed Dependencies
- platform-foundation: `FoundationStack` の `Distribution`(別名、証明書、関数の付与点)
- auth-cognito: `AuthStack` の `siteDomainName`(コールバック・ログアウト・`auth/config`)と SES の引数
- new-post-notification: `NotificationStack` の `siteDomainName`(`SITE_BASE_URL`)と `sesFromEmail`
- 外部: Route 53(既存の公開ホストゾーン)、ACM、CloudFront Functions、SES
- 依存の向き: `DomainCertStack` → `FoundationStack` → `DomainStack`、`DomainStack` → `AuthStack` / `NotificationStack`(送信元の切り替え時のみ)。基盤・認証・通知から `DomainStack` への逆向きの参照は作らない

### Revalidation Triggers
- ホスト名の規則(prod は `app`、dev は `dev`)や `noreply` アドレスの変更(メール内リンク、`auth/config`、Cognito のクライアント URL に影響)
- ドメインの変更(DKIM、MAIL FROM、DMARC、証明書、CloudFront の別名を作り直す)
- `FoundationStack` の `Distribution` の作り方の変更(別名・関数の付与点)
- `AuthStack` / `NotificationStack` の `siteDomainName`、`sesFromEmail` の意味の変更
- 全スタックの env の扱い(リージョンの具体化)の変更

## Architecture

### Existing Architecture Analysis
- 4 つのスタックは `infra/lib/app-stacks.ts` で組み立て、すべて環境非依存(リージョンが未解決)。Foundation の CloudFront は `*.cloudfront.net` を使う
- `AuthStack` は `siteDomainName` から Cognito のコールバック・ログアウト URL と `auth/config` の `redirectUri` / `logoutUri` を作る。`NotificationStack` は `siteDomainName` から `SITE_BASE_URL` を作る。どちらも現在は CloudFront 標準ドメインを受け取っている
- アプリは Host を使わない。許可 Origin は `auth/config` の `redirectUri` から導く。OAC は Host を転送しない
- 既存の送信元は `sesFromEmail` コンテキスト(メールアドレス ID)。これは維持し、ドメイン送信元が指定されたときだけ上書きする

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    subgraph us-east-1
        Cert[DomainCertStack ACM certificate]
    end
    subgraph Main Region
        Found[FoundationStack Distribution plus Redirect Function]
        Dom[DomainStack Alias records SES identity DKIM MAIL FROM DMARC]
        Auth[AuthStack]
        Notif[NotificationStack]
    end
    Zone[(Route 53 hosted zone existing)]
    Cert -->|DNS validation records| Zone
    Cert -->|certificate| Found
    Found -->|distribution| Dom
    Dom -->|alias records DKIM MX TXT DMARC| Zone
    Dom -.->|sender switch only| Auth
    Dom -.->|sender switch only| Notif
    Browser[Browser] --> Zone
    Browser --> Found
    Old[Old cloudfront.net URL] --> Found
```

**Architecture Integration**:
- Selected pattern: 設定値(`DomainConfig`)を 1 か所で検証・導出し、新設 2 スタックと既存 3 スタックへ引数で渡す。ドメイン未指定なら新設スタックを作らず、既存スタックへの引数も省略する
- Domain/feature boundaries: ドメインと DNS と送信ドメイン認証は本仕様。URL と送信元の「利用」は既存スタックが担当し、本仕様は値だけ渡す
- Existing patterns preserved: 機能単位のスタック、一方向の参照、`stage.ts` の命名と削除ポリシー、`NodejsFunction` を使わない小さな関数、コンテキストでの設定
- New components rationale: us-east-1 の制約(証明書)、DNS とメール認証のライフサイクルを基盤から分ける(送信元の切り替えを独立に戻せる)ため
- Steering compliance: IaC は CDK(TypeScript)、IAM は最小権限(新設スタックは IAM ロールを増やさない)、秘密情報は扱わない

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Infrastructure / Runtime | AWS CDK 2.278(既存)、`aws-route53`、`aws-certificatemanager`、`aws-ses`、`aws-cloudfront` | 証明書、DNS、SES ドメイン ID、別名 | 追加の依存パッケージなし |
| Edge | CloudFront Functions(`viewer-request`) | 旧 URL のリダイレクト | JS ランタイムは CDK の既定。外部依存なし |
| Messaging | Amazon SES(Easy DKIM、カスタム MAIL FROM) | 送信ドメイン認証 | ドメイン ID は stage のホスト名 |
| Backend / Services | 変更なし | — | アプリのコードは変更しない |

## File Structure Plan

### Directory Structure
```
infra/lib/
├── domain-config.ts        # コンテキストの検証と、ホスト名・送信元・MAIL FROM ドメインの導出(純粋関数)
├── redirect-function.ts    # 旧 URL のリダイレクト関数のコード生成(純粋関数。ホスト名を埋め込む)
├── domain-cert-stack.ts    # us-east-1 の ACM 証明書(DNS 検証)
└── domain-stack.ts         # Web の A/AAAA、SES ドメイン ID、DKIM、MAIL FROM、DMARC
infra/test/
├── domain-config.test.ts
├── redirect-function.test.ts
├── domain-cert-stack.test.ts
└── domain-stack.test.ts
docs/domain/operations.md   # 運営者向け: 切り替え手順、確認、戻し方
```

### Modified Files
- `infra/lib/stage.ts` — `domainCertStackName`、`domainStackName` を追加
- `infra/lib/foundation-stack.ts` — 任意の `customDomain`(ホスト名、証明書)を受け取り、`Distribution` に別名・証明書・リダイレクト関数を付ける。未指定なら出力は変わらない
- `infra/lib/auth-stack.ts` — 任意の `sesVerifiedDomain` を受け取り、`UserPoolEmail.withSES` に渡す。`siteDomainName` はホスト名を受け取れる(コードの変更なし。呼び出し側が渡す値を変える)
- `infra/lib/notification-stack.ts` — 変更なし(`siteDomainName` と `sesFromEmail` を呼び出し側が渡す値で切り替える)
- `infra/lib/app-stacks.ts` — ドメイン設定の解釈、env の具体化、新設スタックの組み立て、依存の追加
- `docs/architecture/overview.md`、`docs/architecture/current-architecture.drawio`、`README.md` — 構成と手順の追記

## System Flows

### 切り替えの順序(運営者)

```mermaid
sequenceDiagram
    participant Op as Operator
    participant CDK as cdk deploy
    participant R53 as Route 53
    participant SES as SES
    Op->>Op: ドメイン取得 ホストゾーンの委任確認
    Op->>CDK: 1回目 domainName hostedZoneId
    CDK->>R53: 検証レコード エイリアス DKIM MX SPF DMARC
    CDK-->>Op: 証明書 有効化 Web が新URLで到達 旧URLはリダイレクト
    Op->>SES: DKIM と MAIL FROM が SUCCESS か確認
    Op->>CDK: 2回目 domainSender true
    CDK-->>Op: 通知と認証メールの送信元が noreply at host に切替
    Op->>Op: テストメールで DKIM SPF DMARC 通過と受信箱を確認
```

- 1 回目のデプロイでは、送信元は従来のまま。2 回目で初めて送信元を切り替える(要件 5.1、5.2)
- 戻し方は 2 通り: `domainSender` を外す(送信元だけ従来に戻る)、`domainName` を外す(標準 URL に戻る。要件 6.5)

### 旧 URL のリダイレクト

- 関数は `viewer-request` で動く。`Host` が新ホスト名と一致しなければ、`GET` / `HEAD` は 301、それ以外は 308 で `https://<新ホスト名><uri>?<query>` を返す。一致すれば何もしない(要件 2.1、2.2、2.5)
- クエリ(配信停止トークンを含む)は `Location` にそのまま引き継ぐ。関数はオリジンの前で動き、Lambda のログに届かない。CloudFront のアクセスログは有効にしない(要件 2.3、2.4)

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | ホスト名で HTTPS 提供 | FoundationStack(別名)、DomainStack(A/AAAA) | `DomainConfig.hostName` | 切り替えの順序 |
| 1.2 | 有効な証明書 | DomainCertStack、FoundationStack | `certificate` | 切り替えの順序 |
| 1.3 | 認証ゲートを維持 | 変更なし(アプリは Host に依存しない) | — | — |
| 1.4 | 未指定なら従来どおり | app-stacks(新設スタックを作らない、引数を省略) | `parseDomainConfig` が `undefined` | — |
| 1.5 | 不完全・不正な設定でデプロイ中止 | domain-config | `parseDomainConfig` の例外 | — |
| 1.6 | stage の独立 | domain-config(stage でホスト名を分ける)、stage ごとのスタック | `hostName`、スタック名 | — |
| 2.1 | GET/HEAD は恒久リダイレクト | redirect-function | `redirectFunctionCode` | 旧 URL のリダイレクト |
| 2.2 | その他のメソッドは 308 | redirect-function | 同上 | 同上 |
| 2.3 | 配信停止リンクの引き継ぎ | redirect-function(クエリ保持) | 同上 | 同上 |
| 2.4 | クエリを記録しない | redirect-function(オリジン前)、アクセスログ無効 | — | 同上 |
| 2.5 | 往復しない | redirect-function(Host の比較) | 同上 | 同上 |
| 3.1 | ログイン後に新ホスト名へ | AuthStack(`siteDomainName`)、`auth/config` | `redirectUri` | — |
| 3.2 | Google ログインの完了 | AuthStack(コールバック URL) | `callbackUrls` | — |
| 3.3 | ログアウト後に新ログイン画面 | AuthStack(`logoutUrls`、`logoutUri`) | 同上 | — |
| 3.4 | 旧 URL のログイン状態は引き継がない | Cookie がホスト単位であることに依存(設計上の性質) | — | 旧 URL のリダイレクト |
| 3.5 | Google 側の変更不要 | Cognito ドメインを変えない | — | — |
| 4.1 | ドメイン ID と DKIM | DomainStack(`EmailIdentity`) | `Identity.publicHostedZone` | 切り替えの順序 |
| 4.2 | MAIL FROM と SPF | DomainStack(`mailFromDomain = mail.<host>`) | 同上 | 同上 |
| 4.3 | DMARC `quarantine` | DomainStack(TXT `_dmarc.<host>`) | `p=quarantine; pct=100` | 同上 |
| 4.4 | レポート宛先 | DomainStack(任意の `rua`) | `dmarcReportEmail` | — |
| 4.5 | 認証の完了を確認できる | DomainStack の出力、運営者向け手順 | 出力値、確認コマンド | 切り替えの順序 |
| 4.6 | stage 独立の認証と送信元 | stage ごとのドメイン ID | `noreply@<host>` | — |
| 5.1 | 切り替え前は従来の送信元 | app-stacks(`domainSender` が無いとき既存の `sesFromEmail`) | `senderAddress` | 切り替えの順序 |
| 5.2 | 通知の送信元の切り替え | NotificationStack(`sesFromEmail` を導出値にする) | `DomainConfig.senderAddress` | 同上 |
| 5.3 | 認証メールの送信元の切り替え | AuthStack(`sesFromEmail`、`sesVerifiedDomain`) | 同上 | 同上 |
| 5.4 | ドメイン無しの切り替えは中止 | domain-config | 例外 | — |
| 5.5 | メール内リンクを新ホスト名に | NotificationStack(`SITE_BASE_URL`) | `siteDomainName = hostName` | — |
| 5.6 | サンドボックスの制約を明示 | 運営者向け手順 | — | — |
| 5.7 | 通知の動作を変えない | NotificationStack のロジックは変更しない | — | — |
| 6.1 | A / AAAA を作成 | DomainStack | `ARecord`、`AaaaRecord` | 切り替えの順序 |
| 6.2 | 証明書の DNS 検証を自動化 | DomainCertStack(`CertificateValidation.fromDns`) | — | 同上 |
| 6.3 | 指定ゾーン以外に作らない | stack の引数が 1 つのゾーンのみ | `HostedZoneAttributes` | — |
| 6.4 | 既存のゾーンとレコードを変更しない | ゾーンはインポートのみ。レコード名はホスト名の配下のみ | — | — |
| 6.5 | 外すと標準 URL に戻る | app-stacks(未指定なら別名・関数なし) | — | 切り替えの順序 |
| 7.1 | 準備・設定値・順序の手順 | `docs/domain/operations.md` | — | — |
| 7.2 | 認証状態の確認方法 | 同上 | — | — |
| 7.3 | テストメールの確認手順 | 同上 | — | — |
| 7.4 | 戻し方 | 同上 | — | — |
| 7.5 | DNS 反映とログイン切れの注意 | 同上 | — | — |
| 7.6 | 構成図の更新 | `docs/architecture/*` | — | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| domain-config | Infra / 設定 | コンテキストの検証と導出 | 1.4–1.6、5.1、5.2、5.4 | なし | Service |
| redirect-function | Infra / Edge | 旧 URL のリダイレクト | 2.1–2.5 | なし | Service |
| DomainCertStack | Infra | us-east-1 の証明書 | 1.2、6.2 | ホストゾーン (P0) | — |
| DomainStack | Infra | A/AAAA、SES ドメイン ID と DNS | 1.1、4.1–4.6、6.1、6.3、6.4 | FoundationStack (P0)、ホストゾーン (P0) | — |
| FoundationStack(変更) | Infra | 別名・証明書・関数の付与 | 1.1、1.2、2.x、6.5 | DomainCertStack (P0) | — |
| AuthStack / NotificationStack(変更) | Infra | URL と送信元の受け取り | 3.x、5.2、5.3、5.5 | domain-config (P0) | — |

### Infra / 設定

#### domain-config

##### Service Interface
```typescript
export interface DomainConfig {
  readonly zoneName: string;            // 例: example.com(domainName)
  readonly hostedZoneId: string;
  readonly hostName: string;            // prod: app.<zoneName>、dev: dev.<zoneName>
  readonly mailFromDomain: string;      // mail.<hostName>
  readonly senderAddress: string;       // noreply@<hostName>
  readonly useDomainSender: boolean;    // domainSender=true のとき
  readonly dmarcReportEmail: string | undefined;
}

export function parseDomainConfig(
  stage: Stage,
  context: {
    domainName?: string;
    hostedZoneId?: string;
    domainSender?: string | boolean;
    dmarcReportEmail?: string;
  },
): DomainConfig | undefined;
```
- `domainName` も `hostedZoneId` も無ければ `undefined`(従来動作。ただし `domainSender` が真なら例外。要件 5.4)
- どちらか片方だけ、ドメイン名がホスト名として不正(小文字の英数字とハイフン、ドット区切り、末尾にドットなし、各ラベル 63 文字以下)、ホストゾーン ID の形式(`Z` で始まる英数字)が不正、`dmarcReportEmail` がメールアドレスとして不正のときは、不正な項目名を含む `Error` を投げる(要件 1.5)
- ホスト名は stage で決まる(prod は `app`、dev は `dev`)。同じ `zoneName` を stage で共有しても、ホスト名・証明書・ドメイン ID は stage ごとに別になる(要件 1.6、4.6)

#### redirect-function

##### Service Interface
```typescript
/** viewer-request 用の関数コード。ホスト名は合成時に埋め込む。 */
export function redirectFunctionCode(hostName: string): string;
```
- 動作: `Host` が `hostName` と(小文字化して)等しければ `request` をそのまま返す。違えば `statusCode` 301(GET / HEAD)または 308(その他)、`Location: https://<hostName><uri><query>` を返す
- クエリは、CloudFront のイベントの `querystring`(`{ key: { value, multiValue } }`)から再構築する。複数値、空値、特殊文字は URL エンコードを保つ(`encodeURIComponent` を使う)
- 埋め込むホスト名は、ホスト名として検証済みの値のみ(コード注入を避けるため、`JSON.stringify` で埋め込む)

### Infra

#### DomainCertStack(`infra/lib/domain-cert-stack.ts`)
- リージョンは `us-east-1`、`crossRegionReferences: true`
- `acm.Certificate`(`domainName = hostName`、`CertificateValidation.fromDns(zone)`)。ゾーンは `HostedZone.fromHostedZoneAttributes(zoneName, hostedZoneId)` でインポートのみ(要件 6.2〜6.4)
- 削除ポリシー: 証明書は stage の `removalPolicy` に従う。`terminationProtection` は stage が prod のとき

#### DomainStack(`infra/lib/domain-stack.ts`)
- 引数: `config: DomainConfig`、`distribution`(Foundation)、`stage`
- Web: `route53.ARecord` と `AaaaRecord`(`RecordTarget.fromAlias(new CloudFrontTarget(distribution))`、`recordName = hostName`)
- SES: `ses.EmailIdentity`(`identity: Identity.publicHostedZone(zone)` ではなく、サブドメインのため `Identity.domain(hostName)` を使い、DKIM の CNAME 3 つは明示的に作る。`mailFromDomain = mail.<hostName>` の MX と SPF の TXT も作る)
  - ゾーン全体ではなく**ホスト名のドメイン**を ID にするため、CDK の自動レコード生成(ゾーン名と ID を一致させる前提)に頼らず、DKIM の CNAME は `EmailIdentity.dkimRecords` の値から作る
  - `dkimSigning: true`(既定)、`feedbackForwarding: false`
- DMARC: TXT `_dmarc.<hostName>` = `v=DMARC1; p=quarantine; pct=100; adkim=r; aspf=r` に、`dmarcReportEmail` があれば `; rua=mailto:<addr>` を足す(要件 4.3、4.4)
- 出力(`CfnOutput`): `HostName`、`SenderAddress`、`MailFromDomain`。検証手順で確認に使う(要件 4.5)
- IAM ロールは作らない。他スタックのリソースを変更しない

#### FoundationStack の変更
- `customDomain?: { hostName: string; certificate: acm.ICertificate }` を受け取る
- 指定時のみ、`Distribution` に `domainNames = [hostName]`、`certificate`、`minimumProtocolVersion`(TLS 1.2 の推奨値)、`defaultBehavior.functionAssociations`(`viewer-request`、`redirectFunctionCode(hostName)`)を付ける。`Function` のコードは `FunctionCode.fromInline`
- 未指定のときは、現在のテンプレートと同一になる(回帰テストで確認する。要件 1.4)
- アクセスログは有効にしない(要件 2.4)

#### AuthStack / NotificationStack への受け渡し(`app-stacks.ts`)
- `siteDomainName`: ドメイン指定時は `hostName`、未指定時は `distribution.distributionDomainName`
- 送信元: `useDomainSender` が真のとき、NotificationStack の `sesFromEmail` と AuthStack の `sesFromEmail` を `senderAddress` にし、AuthStack に `sesVerifiedDomain = hostName` を渡す。そうでなければ従来の `sesFromEmail` コンテキストを使う(要件 5.1〜5.3)
- 切り替え時のみ、`AuthStack` と `NotificationStack` に `DomainStack` への依存を追加する(ドメイン ID が先に作られるようにする)
- ドメイン指定時は、全スタックに `env = { account: CDK_DEFAULT_ACCOUNT, region: CDK_DEFAULT_REGION }` を渡す。どちらかが無ければ、設定名を含むエラーで中止する。ドメイン未指定のときは env を渡さない(従来どおり)
- `sesRegion` の検査(`assertSesRegionMatchesStack`)は、env が具体化されるため、ドメイン指定時はスタックのリージョンとの比較が合成時にも働く

## Data Models
永続データは持たない。設定値(`DomainConfig`)は CDK のコンテキストから導出し、リポジトリに秘密情報を置かない。

## Error Handling

### Error Strategy
- 設定の不備は、合成時に不正な項目名を含むエラーで中止する(要件 1.5、5.4)
- DNS の反映遅れによる証明書の検証待ちは、CloudFormation が待つ。長引く場合は手順書の「委任の確認」を案内する
- 認証の未完了(DKIM / MAIL FROM が `PENDING`)は、デプロイでは検出しない。運営者が確認してから `domainSender` を有効にする(手順と出力で補助)

### Monitoring
- 新しい実行時コンポーネントは CloudFront Function のみ。CloudWatch のメトリクス(関数のエラー、実行回数)を手順書で案内する。アラームは設けない
- メールの到達性の確認は、受信ヘッダー(`Authentication-Results`)と SES の DKIM / MAIL FROM の状態で行う

## Testing Strategy

### Unit Tests
- `domain-config`: 未指定は `undefined`、片方だけは項目名つきのエラー、不正なドメイン名・ホストゾーン ID・メールアドレスはエラー、`domainSender` だけ指定はエラー、prod と dev でホスト名・送信元・MAIL FROM が異なる(1.4〜1.6、4.6、5.1、5.4)
- `redirect-function`: 生成コードを評価して、新ホスト名はそのまま通り、旧ホスト名は GET / HEAD で 301、POST は 308、パスとクエリ(複数値、特殊文字、トークン)が保たれ、ホスト名が埋め込みに安全であること(2.1〜2.5)

### Infrastructure Tests(テンプレート)
- `DomainCertStack`: us-east-1、DNS 検証、ホスト名が `DomainName`(1.2、6.2)
- `DomainStack`: A / AAAA のエイリアスがホスト名で、CloudFront を指す。SES のドメイン ID、DKIM の CNAME 3 つ、MAIL FROM の MX と SPF、`_dmarc` の `p=quarantine`、`rua` は指定時のみ。レコードがホスト名とその配下に限られ、IAM ロールが無い(1.1、4.1〜4.5、6.1、6.3、6.4)
- `FoundationStack`: 指定時は別名・証明書・`viewer-request` の関数が付く。**未指定のテンプレートは、変更前と完全に同一**(1.4、6.5)
- `app-stacks`: 未指定は従来の 4 スタックのまま、指定時は新設 2 スタックが増える。`domainSender` の有無で、`NotificationStack` の `SES_FROM_EMAIL` と `SITE_BASE_URL`、`AuthStack` の `EmailConfiguration` と `auth/config` の URL、コールバック・ログアウト URL が切り替わる。`domainSender` だけの指定はエラー。env が無いとエラー(1.5、3.1〜3.3、5.1〜5.5)

### Manual / 運用確認(手順書)
- DKIM・MAIL FROM が `SUCCESS`、DMARC の公開、証明書の有効化、新 URL でのログイン、旧 URL のリダイレクト、テストメールの `Authentication-Results`(dkim=pass、spf=pass、dmarc=pass)と受信箱への配信、配信停止リンク(要件 3.x、4.5、5.x、7.2、7.3)

## Security Considerations
- 秘密情報は扱わない。新設スタックは IAM ロールを作らない
- リダイレクトの `Location` は、検証済みの固定ホスト名に `uri` とクエリを連結する。ホスト名はリクエストの値を使わないため、オープンリダイレクトにならない
- DMARC は最初から `quarantine`。認証前に送信元を切り替えない運用で、正規のメールの隔離を避ける
- ホストゾーン ID は指定ゾーンのみ。レコード名はホスト名の配下に限り、他のレコードを変更しない

## Migration Strategy

```mermaid
flowchart TD
    A[ドメイン取得とホストゾーンの委任確認] --> B[1回目 domainName hostedZoneId でデプロイ]
    B --> C{証明書と Web が新 URL で到達 DKIM と MAIL FROM が SUCCESS}
    C -- いいえ --> D[DNS の反映を待つ 委任を確認]
    D --> C
    C -- はい --> E[2回目 domainSender true でデプロイ]
    E --> F[テストメールで認証と受信箱を確認]
    F -- 問題あり --> G[domainSender を外して再デプロイ]
    F -- 問題なし --> H[運用開始]
```
- ロールバック: 送信元のみ戻すなら `domainSender` を外す。完全に戻すなら `domainName` と `hostedZoneId` を外す(別名・関数・DNS・証明書・ドメイン ID が削除される。prod の証明書は `RETAIN`)
- 検証ポイント: 各段階で手順書の確認コマンドを実行する。SES のサンドボックス中は、Cognito の認証メールが検証済みの宛先にしか届かないため、切り替えは本番アクセスの承認後を推奨する
