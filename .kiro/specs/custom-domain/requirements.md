# Requirements Document

## Project Description (Input)
運営者が、通知メールの送信元と Web の公開 URL を独自ドメイン(stage ごとのサブドメイン)で運用できるようにする。現状は、送信元が個人の Gmail アドレスで DKIM 署名ができず、通知メールが迷惑メールに分類される。Web も CloudFront の標準 URL のままである。独自ドメインで SES のドメイン認証(DKIM、SPF、DMARC)と Web の HTTPS 公開を行い、ログイン、通知メール、配信停止リンクが新しい URL で一貫して動く状態にする。詳細は `brief.md` を参照。

## Introduction
本仕様は、独自ドメインの導入によって、(1) Web の公開 URL、(2) メールの送信ドメイン認証、(3) 既存機能(ログイン、通知)の URL と送信元の追従、を運営者が安全に切り替えられるようにする。ドメイン名とホストゾーンは運営者の設定で与え、未設定のときは従来の動作(CloudFront の標準 URL と、既存の送信元)を変えない。

## Boundary Context
- **In scope**: stage ごとのサブドメインでの Web 公開、旧 URL(CloudFront 標準 URL)から新 URL へのリダイレクト、ログイン・ログアウトの戻り先の追従、メール送信ドメインの認証(DKIM、MAIL FROM による SPF、DMARC)、通知メールと認証メールの送信元の切り替え、通知メール内リンクの URL、運営者向けの切り替え手順
- **Out of scope**: ドメインの取得(運営者が事前に行う)、SES の本番アクセス申請、認証画面のホスト UI ドメインの独自化、WAF、複数の公開ドメインの同時運用、メールの文面や送信ロジックの変更
- **Adjacent expectations**: auth-cognito は、戻り先 URL の設定値を受け取って動く。new-post-notification は、サイトの URL と送信元アドレスを設定値として受け取って動く。Google のログイン設定(承認済みリダイレクト URI)は認証基盤側のドメイン宛てのため、本仕様では変更しない

## Requirements

### Requirement 1: stage ごとの独自ドメインでの Web 公開
**Objective:** As a 運営者, I want 利用者が stage ごとのサブドメインで Web にアクセスできること, so that 標準 URL ではなく自分のドメインでサイトを公開できる

#### Acceptance Criteria
1. Where 独自ドメインが設定されている, the Web Site shall 設定された stage ごとのホスト名(prod と dev で異なる)で、HTTPS によって全ページを提供する
2. The Web Site shall 独自ドメインでの HTTPS 接続に、そのホスト名に対して有効な証明書を提示する
3. Where 独自ドメインが設定されている, the Web Site shall 独自ドメインでも、従来と同じ認証ゲート(全ページログイン必須、公開パスの例外)を適用する
4. Where 独自ドメインが設定されていない, the Web Site shall 従来どおり CloudFront の標準 URL で動作し、既存の挙動を変えない
5. If 独自ドメインの設定が不完全または不正である(ドメイン名とホストゾーンの片方だけの指定、ホスト名として不正な値、など), the Infrastructure Deployment shall 不足または不正な項目の名前を示してデプロイを中止する
6. When prod と dev の両方に独自ドメインを設定する, the Web Site shall 2 つの stage のホスト名、証明書、メール認証を互いに独立して提供する

### Requirement 2: 旧 URL からのリダイレクト
**Objective:** As a 利用者, I want 古い URL(標準 URL)から新しい URL へ自動的に移動できること, so that 過去のブックマークや過去に届いたメールのリンクが使い続けられる

#### Acceptance Criteria
1. Where 独自ドメインが設定されている, when 利用者が CloudFront の標準 URL に GET または HEAD でアクセスする, the Web Site shall 同じパスとクエリ文字列を保った新ホスト名の URL へ恒久的にリダイレクトする
2. Where 独自ドメインが設定されている, when 利用者が標準 URL に GET と HEAD 以外のメソッドでアクセスする, the Web Site shall メソッドと本文を保てるリダイレクトで新 URL へ誘導する
3. When 過去の通知メールの配信停止リンク(標準 URL)が開かれる, the Web Site shall トークンを保ったまま新 URL の配信停止の確認画面へ到達させる
4. The Web Site shall リダイレクトの際に、クエリ文字列(配信停止トークンを含む)をログに記録しない
5. While 利用者が新ホスト名で操作している, the Web Site shall 標準 URL へのリダイレクトを返さない(リダイレクトの往復を起こさない)

### Requirement 3: ログインとログアウトの新 URL への追従
**Objective:** As a 利用者, I want 新しい URL でログイン、Google ログイン、ログアウトが完結すること, so that 独自ドメインへの移行後も同じように使える

#### Acceptance Criteria
1. Where 独自ドメインが設定されている, when 利用者がログインに成功する, the Web Site shall 新ホスト名の画面へ利用者を戻す
2. Where 独自ドメインが設定されている, when 利用者が Google ログインを完了する, the Web Site shall 新ホスト名のコールバックでログインを完了する
3. Where 独自ドメインが設定されている, when 利用者がログアウトする, the Web Site shall 新ホスト名のログイン画面へ戻す
4. When 利用者が標準 URL のログイン状態のまま新 URL へ移動する, the Web Site shall 新 URL ではあらためてログインを求める(標準 URL のログイン状態を引き継がない)
5. The Web Site shall Google 側の承認済みリダイレクト URI の変更なしで、新 URL のログインが完結する

### Requirement 4: メール送信ドメインの認証
**Objective:** As a 運営者, I want 送信ドメインが DKIM、SPF、DMARC で認証されること, so that 通知メールと認証メールが迷惑メールに分類されにくくなる

#### Acceptance Criteria
1. Where 独自ドメインが設定されている, the Mail Domain shall stage ごとのホスト名を、DKIM 署名が有効なドメインとして認証する
2. Where 独自ドメインが設定されている, the Mail Domain shall 送信元ドメインと整合する MAIL FROM ドメインを設定し、SPF で整合するようにする
3. Where 独自ドメインが設定されている, the Mail Domain shall DMARC のポリシーを、最初から隔離(quarantine)にして公開する
4. Where DMARC の集計レポートの宛先が設定されている, the Mail Domain shall その宛先をレポートの受信先として公開する
5. When 認証に必要な DNS レコードが公開される, the Mail Domain shall 運営者が認証の完了(DKIM、MAIL FROM)を確認できる状態にする
6. The Mail Domain shall stage ごとに独立した認証と送信元アドレスを持ち、dev のメールが prod の送信実績に影響しない

### Requirement 5: 送信元の切り替え(通知メールと認証メール)
**Objective:** As a 運営者, I want ドメイン認証の完了を確認してから送信元を独自ドメインに切り替えられること, so that 認証前の送信で通知が失われない

#### Acceptance Criteria
1. While 送信元の切り替えが指定されていない, the Notification Service shall 従来の送信元アドレスでメールを送る
2. When 運営者が送信元の切り替えを指定する, the Notification Service shall 通知メールの送信元を、stage ごとのホスト名の `noreply` アドレスにする
3. When 運営者が送信元の切り替えを指定する, the Auth Service shall 認証メール(確認コードなど)の送信元を、同じ `noreply` アドレスにする
4. If 送信元の切り替えが指定されているが、独自ドメインが設定されていない, the Infrastructure Deployment shall 理由を示してデプロイを中止する
5. Where 独自ドメインが設定されている, the Notification Service shall 通知メール内の通知設定リンクと配信停止リンクを、新ホスト名の URL にする(送信元の切り替えの有無に関わらない)
6. While SES がサンドボックスである, the Mail Domain shall 認証メールが検証済みの宛先にしか届かない制約を、運営者向けの手順で明示する
7. The Notification Service shall 送信元の切り替えの前後で、通知の検知、重複防止、配信停止の動作を変えない

### Requirement 6: DNS と証明書の管理
**Objective:** As a 運営者, I want DNS と証明書がコードで再現可能に管理されること, so that 手作業による設定漏れを避けられる

#### Acceptance Criteria
1. Where 独自ドメインが設定されている, the Infrastructure Deployment shall Web のホスト名を CloudFront へ向ける DNS レコード(IPv4 と IPv6)を作成する
2. Where 独自ドメインが設定されている, the Infrastructure Deployment shall 証明書の所有確認に必要な DNS レコードを作成し、人手による確認操作なしに証明書を有効にする
3. The Infrastructure Deployment shall 運営者が指定したホストゾーン以外の DNS レコードを作成しない
4. The Infrastructure Deployment shall 既存のホストゾーンとその既存のレコードを削除・変更しない
5. When 独自ドメインの設定を外して再デプロイする, the Infrastructure Deployment shall Web を標準 URL で到達可能な状態に戻す

### Requirement 7: 運営者向け手順と確認
**Objective:** As a 運営者, I want 切り替えの手順、確認方法、戻し方が文書化されていること, so that 迷惑メールの解消を確認しながら安全に移行できる

#### Acceptance Criteria
1. The Operations Guide shall ドメインの取得とホストゾーンの準備、設定値(ドメイン名、ホストゾーン、レポート宛先、送信元の切り替え)、デプロイの順序を記載する
2. The Operations Guide shall DKIM と MAIL FROM の認証状態、DMARC の公開、証明書の有効化を確認するコマンドまたは画面を記載する
3. The Operations Guide shall 送信元の切り替え後に、自分宛てのテストメールで受信箱への配信、認証結果(DKIM、SPF、DMARC の通過)、配信停止リンクの動作を確認する手順を記載する
4. The Operations Guide shall 問題が起きたときに、送信元の切り替えだけを戻す手順と、独自ドメインを外して標準 URL に戻す手順を記載する
5. The Operations Guide shall DNS の反映に時間がかかる場合があること、標準 URL からの移行で既存のログイン状態が切れることを記載する
6. When 構成が変わる, the Architecture Documentation shall 独自ドメイン、DNS、証明書、メール認証、リダイレクトを含めて更新される
