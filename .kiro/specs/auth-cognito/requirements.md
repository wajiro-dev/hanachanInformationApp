# Requirements Document

## Project Description (Input)
複数ユーザーが利用するため、利用者を識別し、全ページをログイン必須にする必要がある(現状は認証なし)。Cognito でサインアップ/ログイン/ログアウトができ、Google ログインが使えるようにし、未ログインのユーザーはログイン画面へ誘導されるようにする。

- アプローチ: Cognito User Pool + Hosted UI(または自前画面)。Google は外部 IdP として連携。
- スコープ(In): User Pool、サインアップ/ログイン/ログアウト、Google 連携、セッション管理、全ルートの認可、認証メール(Cognito×SES)
- スコープ(Out): 情報表示、新着通知、ユーザー設定の通知ON/OFF(new-post-notification)
- 見直し: 2段階認証(TOTP)は今回のスコープ外(将来必要になった時点で別途検討)
- 制約: Google OAuth 設定とプライバシーポリシーが必要。SES サンドボックスに注意。
- Upstream: platform-foundation / Downstream: info-feed, new-post-notification

## Introduction
本仕様は、ファンサイトの利用者を識別し、全ページをログイン必須にする認証機能を定める。利用者はメールアドレスとパスワード、または Google アカウントでログインできる。2段階認証は本仕様では扱わない。未ログインのユーザーはログイン画面へ誘導される。ログイン画面は本アプリ内の自前画面で提供する。

## Boundary Context
- **In scope**: サインアップ(メール確認つき)、ログイン、ログアウト、パスワード再設定、Google ログイン、ログイン状態の保持、全ページのログイン必須化、認証関連メールの送信、認証済みユーザー情報の後続機能への提供
- **Out of scope**: 情報一覧の表示(info-feed)、新着通知とその ON/OFF 設定(new-post-notification)、AI チャット(ai-chatbot)、2段階認証(TOTP)、管理者向けのユーザー管理画面
- **Adjacent expectations**: 基盤(platform-foundation)のルーティングと実行環境、ヘルスチェックの経路を前提とする。後続機能(info-feed、new-post-notification、ai-chatbot)は、本機能が提供する認証済みユーザー情報を利用し、未認証の要求は本機能が拒否することを前提とする。認証メールの送信元や宛先の制約(送信環境の制限)は運用上の前提条件として扱う。

## Requirements

### Requirement 1: サインアップとメールアドレス確認
**Objective:** As a ファン, I want メールアドレスとパスワードでアカウントを作成したい, so that サイトの機能を利用できる

#### Acceptance Criteria
1. When 未登録のユーザーが有効なメールアドレスとパスワードでサインアップを送信した, the Auth Service shall アカウントを未確認状態で作成し、確認コードを記載したメールをそのアドレスへ送信する
2. When ユーザーがサインアップに続けて正しい確認コードを入力した, the Auth Service shall メールアドレスを確認済みにし、パスワードの再入力を求めずにそのままログイン状態にする
3. If ユーザーが誤った、または期限切れの確認コードを入力した, then the Auth Service shall 確認に失敗したことを表示し、確認コードの再送を選べるようにする
4. If 登録済みのメールアドレスでサインアップが送信された, then the Auth Service shall 登録内容が他者に推測されない形でエラーまたは案内を表示する
5. If パスワードがパスワード規則を満たさない, then the Auth Service shall 満たすべき規則を示してサインアップを拒否する
6. While メールアドレスが未確認である, the Auth Service shall そのアカウントでのログインを許可しない
7. The Auth Service shall サインアップをメールアドレスの確認を経れば誰でも行える状態にする
8. If 確認コードの入力時にサインアップ時のパスワードを引き継げない(画面を閉じた、再読み込みした、別の端末で入力したなど), then the Auth Service shall メールアドレスを確認済みにしたうえで、ログイン画面へ誘導する

### Requirement 2: パスワードでのログインとログアウト
**Objective:** As a 登録済みのファン, I want メールアドレスとパスワードでログイン・ログアウトしたい, so that 自分のアカウントとして安全にサイトを使える

#### Acceptance Criteria
1. When 確認済みのユーザーが正しいメールアドレスとパスワードを送信した, the Auth Service shall ログイン状態にし、サイトの利用を許可する
2. If メールアドレスまたはパスワードが正しくない, then the Auth Service shall どちらが誤りかを特定できない共通のエラーメッセージを表示してログインを拒否する
3. When ログイン中のユーザーがログアウトを実行した, the Auth Service shall ログイン状態を終了し、ログイン画面へ遷移させる
4. When ログアウトした後に保護されたページへアクセスした, the Auth Service shall ログイン画面へ誘導する
5. If ログイン試行が短時間に繰り返し失敗した, then the Auth Service shall 一時的にそのアカウントでのログインを制限し、その旨を表示する

### Requirement 3: パスワードの再設定
**Objective:** As a ファン, I want パスワードを忘れたときに再設定したい, so that アカウントに再びアクセスできる

#### Acceptance Criteria
1. When ユーザーがパスワード再設定を依頼した, the Auth Service shall 登録の有無を判別できない同一の案内を表示し、登録済みの場合のみ再設定用コードを記載したメールを送信する
2. When ユーザーが正しい再設定コードと規則を満たす新しいパスワードを送信した, the Auth Service shall パスワードを更新し、新しいパスワードでログインできるようにする
3. If 再設定コードが誤っている、または期限切れである, then the Auth Service shall 再設定に失敗したことを表示し、再依頼を選べるようにする

### Requirement 4: Google ログイン
**Objective:** As a ファン, I want Google アカウントでログインしたい, so that パスワードを管理せずに利用できる

#### Acceptance Criteria
1. When ユーザーが Google でログインを選択した, the Auth Service shall Google の認証画面へ誘導し、認証と同意が成功した時点でログイン状態にする
2. When 初めて Google でログインしたユーザーのメールアドレスが未登録である, the Auth Service shall そのユーザーのアカウントを作成してログイン状態にする
3. When Google でログインしたユーザーのメールアドレスが、パスワード方式の登録済みアカウントと一致した, the Auth Service shall 両者を同一のユーザーとして扱い、同じ利用者情報でログイン状態にする
4. If ユーザーが Google の認証または同意を拒否した、あるいは認証に失敗した, then the Auth Service shall ログイン画面へ戻し、ログインできなかったことを表示する
5. If Google から確認済みのメールアドレスが得られない, then the Auth Service shall ログインを拒否し、その理由を表示する
6. The Auth Service shall Google ログインの画面または案内から、プライバシーポリシーを参照できるようにする

### Requirement 5: ログイン状態の保持と期限切れ
**Objective:** As a ファン, I want 一度ログインしたら一定期間は再ログインせずに使いたい, so that 毎回の入力の手間を減らせる

#### Acceptance Criteria
1. While ログイン状態が有効である, the Auth Service shall ユーザーが再ログインなしでサイトを利用できるようにする
2. The Auth Service shall ログイン状態を、最後のログインから最長1日間保持する
3. When ログイン状態の保持期間が過ぎた, the Auth Service shall 次のアクセス時にログイン画面へ誘導する
4. If ログイン状態の情報が不正、改ざんされている、または失効している, then the Auth Service shall その要求を未ログインとして扱い、ログイン画面へ誘導する
5. When ユーザーがログアウトした, the Auth Service shall そのブラウザでの以降のアクセスを未ログインとして扱う

### Requirement 6: 全ページのログイン必須化
**Objective:** As a サイト運営者, I want 全ページをログインしたユーザーだけに公開したい, so that 利用者を識別し、非ログインのアクセスを防げる

#### Acceptance Criteria
1. When 未ログインのユーザーが保護されたページへアクセスした, the Auth Service shall ページの内容を返さずにログイン画面へ誘導する
2. When 未ログインの要求が画面遷移を伴わない呼び出し(データ取得や送信)である, the Auth Service shall 処理を実行せず、未認証であることを示す応答を返す
3. The Auth Service shall ログイン画面、サインアップ、確認コード入力、パスワード再設定、Google ログインの開始と完了、およびヘルスチェックを除くすべてのルートで、ログインを必須にする
4. While ユーザーがログイン済みである, the Auth Service shall ログイン画面やサインアップ画面へのアクセスを、サイトの最初のページへ誘導する
5. When 後続機能が新しいルートを追加した, the Auth Service shall 明示的に除外されない限りそのルートにもログインを必須とする

### Requirement 7: 認証済みユーザー情報の提供
**Objective:** As a 後続機能の開発者, I want ログイン中のユーザーを識別できる情報を受け取りたい, so that 機能ごとにユーザーを区別して処理できる

#### Acceptance Criteria
1. When ログイン済みのユーザーが保護されたルートへアクセスした, the Auth Service shall そのユーザーを一意に識別できる情報とメールアドレスを後続機能へ提供する
2. The Auth Service shall パスワード方式と Google 方式のどちらでログインしても、同一人物には同一のユーザー識別情報を提供する
3. If ユーザー情報を取得できない, then the Auth Service shall その要求を未ログインとして扱い、後続機能の処理を実行しない

### Requirement 8: 認証メールとセキュリティ
**Objective:** As a ファン, I want 認証に関するメールを確実に受け取り、情報が安全に扱われてほしい, so that 安心してアカウントを使える

#### Acceptance Criteria
1. The Auth Service shall 確認コードおよび再設定コードのメールを、サイトの名称が分かる件名と本文で送信する
2. If 認証メールの送信に失敗した, then the Auth Service shall 送信できなかったことを表示し、再送を選べるようにする
3. The Auth Service shall パスワード、確認コード、認証コード、ログイン状態の情報を、画面表示やログに平文で出力しない
4. The Auth Service shall ログインに関する通信を暗号化された接続でのみ受け付ける
5. The Auth Service shall サイト内に、非公式サイトであること、およびプライバシーポリシーへの案内を表示する
6. Where 認証メールの送信環境に宛先の制限がある, the Auth Service shall 制限を運用上の前提条件として文書化し、制限により届かない場合も利用者に誤った成功表示をしない
