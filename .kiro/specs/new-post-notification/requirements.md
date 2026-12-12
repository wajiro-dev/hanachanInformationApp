# Requirements Document

## Project Description (Input)
ユーザーが新着情報を自分で見に行く必要がある(現状は通知なし)。新着を検知し、通知をONにしたユーザーにSESでメール送信する。ユーザーは通知のON/OFFと配信停止ができる。

- **アプローチ**: EventBridgeのスケジュール + Lambdaで新着検知、SESで送信。通知設定はDynamoDBに保存。
- **対象範囲(In)**: 新着検知、SES送信、通知設定、配信停止、重複送信防止
- **対象外(Out)**: Xの投稿を自前で監視・保存すること、情報取得の実装(info-feed)、認証(auth-cognito)
- **上流**: auth-cognito, info-feed / **下流**: なし
- **制約**: SESは本番アクセス申請が必要。通知対象は規約上取得が許可された情報源のみ。特定電子メール法に沿い配信停止手段を用意する。

## Introduction
本仕様は、info-feed が保持する公式サイト(equal-love.jp)のNEWSとSCHEDULEの取得結果から新着を検知し、通知をONにしているログイン済みユーザーへメールで知らせる「新着メール通知」を定める。ユーザーは通知のON/OFFを自分で切り替えられ、メール内のリンクからログインせずに配信を停止できる。

次の方針とする。
- 通知は1日1回、毎朝日本時間の7時に確認して送る。
- 通知の対象は、NEWSは前回の7時以降に検知した新着すべて、SCHEDULEはその日(日本時間)の予定とする。
- 新規ユーザーの通知設定は、初回ログイン時にONとして登録する。ユーザーはいつでもOFFにできる。
- メールは、NEWSの新着1件、またはその日の予定1件につき、それぞれ1通を送る。
- 通知は、info-feed が保持する取得結果だけを根拠にし、公式サイトやSNSへ独自にアクセスしない。

## Boundary Context
- **In scope**: 新着の検知、通知対象ユーザーへのメール送信、通知のON/OFF設定(初回ログイン時の初期登録を含む)、メール内リンクからの配信停止、同じ新着を同じユーザーへ重複して送らない制御、送信失敗時の扱い、運営者向けの記録と有効・無効の切り替え
- **Out of scope**: 公式サイトからの情報取得・絞り込み・保持(info-feed)、ログイン・ログアウト・アクセス制御・ユーザー登録(auth-cognito)、Xおよびその他のSNSの監視・取得・保存、AIチャット(ai-chatbot)、メール以外の通知手段(プッシュ通知など)、通知の頻度や対象の細かな個別設定
- **Adjacent expectations**: info-feed が、新着の取得結果(タイトル、日付、カテゴリ、リンク先)を保持し、本機能が参照できることを前提とする。info-feed の自動取得が無効な間は新しい取得結果が増えないため、本機能も新たな新着を検知しない。auth-cognito が、ユーザーを一意に識別でき、通知先のメールアドレスを確認できることを前提とする。取得結果を更新・削除する責任は info-feed にあり、本機能は取得結果を変更しない。

## Requirements

### Requirement 1: 新着の検知
**Objective:** As a 運営者, I want 公式サイトの新着を自動で見つけたい, so that ユーザーへ遅れずに知らせられる

#### Acceptance Criteria
1. The Notification Service shall 毎日、日本時間の7時に1回、通知の対象の有無を確認して送信する(確認と送信は1日1回とし、それ以外の時刻には行わない)
2. When 確認の結果、info-feed が保持する取得結果に、まだ通知の対象にしていないNEWSの項目がある, the Notification Service shall その項目を新着として検知する
3. When 確認の結果、info-feed が保持するSCHEDULEの予定に、日付がその日(日本時間)であり、その日付ではまだ通知していないものがある, the Notification Service shall その予定を当日の通知の対象として検知する
4. The Notification Service shall 新着の検知を、公式サイト、SNS、その他の外部サイトへアクセスせずに、info-feed が保持する取得結果だけで行う
5. The Notification Service shall NEWSの同じ項目(リンク先が同じもの)と、SCHEDULEの同じ予定の同じ日付を、2回以上検知しない
6. When 本機能の運用を初めて開始した, the Notification Service shall その時点で既に保持されているNEWSの項目を新着として扱わず、通知を送らない(その日の予定は、通常どおり当日の通知の対象とする)
7. If 検知した新着が、info-feed の絞り込み後の対象(大場花菜さんまたは＝LOVE全体)に含まれない, then the Notification Service shall その項目を通知しない
8. When SCHEDULEの既存の予定の日付が変わった, the Notification Service shall 変更後の日付の当日にだけ通知の対象とし、変更前の日付では通知しない。日付以外の内容(タイトルなど)だけが変わった場合は、同じ日付では再通知しない

### Requirement 2: 新着メールの送信
**Objective:** As a 通知をONにしたファン, I want 新着をメールで受け取りたい, so that サイトを見に行かなくても新着を知れる

#### Acceptance Criteria
1. When 通知の対象(NEWSの新着、またはその日の予定)を検知した, the Notification Service shall 通知がONのすべてのユーザーへ、その内容を知らせるメールを送る
2. The Notification Service shall メールを、NEWSの新着1件、またはその日の予定1件につき、それぞれ1通として送る
3. The Notification Service shall 通知がOFFのユーザーへ、メールを送らない
4. The Notification Service shall メールの本文に、項目のタイトル、日付、カテゴリ、公式サイト上の元ページへのリンク、NEWSの新着かSCHEDULEの予定かの区別を含める
5. The Notification Service shall メールの本文に、公式サイトの本文や画像を含めない
6. The Notification Service shall メールに、非公式のファンサイトであることと、情報の出典(公式サイト)を記載する
7. The Notification Service shall メールを、ユーザーが登録しているメールアドレスにだけ送り、他のユーザーのメールアドレスを宛先や本文に含めない
8. When 同時に複数の新着を検知した, the Notification Service shall 短時間にメールが集中して送信の上限を超えないよう、送信の間隔を調整する

### Requirement 3: 重複送信の防止
**Objective:** As a ファン, I want 同じ新着のメールを何度も受け取りたくない, so that 通知を煩わしく感じずに使える

#### Acceptance Criteria
1. The Notification Service shall 同じ新着を、同じユーザーへ2通以上送らない
2. When 新着の確認や送信の処理が重複して実行された, the Notification Service shall 同じ新着を同じユーザーへ重複して送らない
3. If 送信の途中で処理が中断された, then the Notification Service shall 同じ通知の対象について、再実行で、まだ送信していないユーザーにだけ続きを送る
4. When ユーザーが通知をOFFにしてから再びONにした, the Notification Service shall OFFの間に検知した新着を、さかのぼって送らない
5. When 新しいユーザーの通知設定が初めて登録された, the Notification Service shall その登録より前に検知した新着を、そのユーザーへ送らない

### Requirement 4: 通知設定(ON/OFF)
**Objective:** As a ログイン済みのファン, I want 通知のON/OFFを自分で切り替えたい, so that 必要なときだけメールを受け取れる

#### Acceptance Criteria
1. When ユーザーが初めてログインした, the Notification Service shall そのユーザーの通知設定を、ONで登録する
2. When 初めてログインしたユーザーの通知設定をONで登録した, the Notification Service shall その旨と、通知をOFFにする方法を、ユーザーが画面で確認できるようにする
3. While ユーザーがログインしている, the Notification Service shall 通知設定の現在の状態(ONまたはOFF)と、切り替えるための操作を表示する
4. When ユーザーが通知設定をOFFに切り替えた, the Notification Service shall 以降の新着をそのユーザーへ送らない
5. When ユーザーが通知設定をONに切り替えた, the Notification Service shall 以降に検知した新着から、そのユーザーへ送る
6. When ユーザーが通知設定を切り替えた, the Notification Service shall 切り替え後の状態を、画面で確認できるように表示する
7. If 通知設定の保存に失敗した, then the Notification Service shall 失敗した旨を表示し、設定を変更前の状態のまま保つ
8. While ユーザーがログインしていない, the Notification Service shall 通知設定の画面と内容を表示せず、ログインを求める
9. The Notification Service shall 各ユーザーが、自分の通知設定だけを閲覧・変更できるようにする
10. The Notification Service shall 通知設定の画面を、スマートフォンの画面幅でも読める配置で表示する

### Requirement 5: 配信停止
**Objective:** As a メールを受け取ったファン, I want メールから簡単に配信を止めたい, so that 不要なメールを確実に止められる

#### Acceptance Criteria
1. The Notification Service shall すべての通知メールの本文に、配信を停止するためのリンクを含める
2. When ユーザーがメール内の配信停止リンクを開いた, the Notification Service shall ログインを求めずに、そのユーザーを配信停止の確認画面へ案内する
3. When ユーザーが配信停止の確認画面で停止を確定した, the Notification Service shall そのユーザーの通知設定をOFFにし、停止した旨を画面に表示する
4. When ユーザーが配信停止を確定した, the Notification Service shall 以降の新着をそのユーザーへ送らない
5. The Notification Service shall 配信停止リンクを、リンクを受け取ったユーザー本人のメールアドレスにだけ紐づけ、他のユーザーの設定を変更できないようにする
6. If 配信停止リンクが不正、または有効でない, then the Notification Service shall 設定を変更せず、配信停止できなかった旨と、ログインして通知設定からOFFにできる旨を表示する
7. The Notification Service shall 配信停止の確認画面を、メールを受け取ってから停止を確定するまで、ログインなしで操作できるようにする
8. When 配信停止を確定した後に、同じユーザーが通知設定をONに切り替えた, the Notification Service shall 以降の新着を再び送る
9. The Notification Service shall 配信停止の操作が、メールソフトのスキャンなどによるリンクの自動アクセスだけでは確定されないようにする

### Requirement 6: 送信失敗時の挙動
**Objective:** As a 運営者, I want 送信に失敗しても全体が止まらないようにしたい, so that 一部の不具合で他のユーザーへの通知が止まらない

#### Acceptance Criteria
1. If あるユーザーへのメール送信に失敗した, then the Notification Service shall 失敗を記録し、他のユーザーへの送信を続ける
2. If 一時的な原因でメール送信に失敗した, then the Notification Service shall 一定の回数まで、間隔を空けて再送を試みる
3. If 再送の上限を超えても送信できない, then the Notification Service shall その送信を諦め、運営者が確認できる形で記録する
4. If メールの宛先が届かない状態(宛先不明、受信拒否、迷惑メール報告など)であることを検知した, then the Notification Service shall そのユーザーへの以降の送信を止め、運営者が確認できる形で記録する
5. If 新着の確認の途中で、info-feed の取得結果を読み取れない, then the Notification Service shall 新着を通知済みとして扱わず、次の確認で再び検知できる状態を保つ
6. The Notification Service shall 新着の確認の失敗や送信の失敗が、サイトの画面表示に影響を与えないようにする
7. When 通知を、NEWSは一定の期間内、SCHEDULEは予定の当日中に送信できなかった, the Notification Service shall その通知を以降送らず、運営者が確認できる形で記録する

### Requirement 7: 運営と法令・規約への適合
**Objective:** As a 運営者, I want 規約と法令を守った通知にしたい, so that 実在の人物とユーザーに迷惑をかけずに運用できる

#### Acceptance Criteria
1. The Notification Service shall 新着メールの通知を、運営者が有効・無効に切り替えられるようにする
2. While 新着メールの通知が無効である, the Notification Service shall メールを送らず、新着の確認も行わない
3. While info-feed の公式サイトからの自動取得が無効である, the Notification Service shall 新たな新着を検知せず、メールを送らない
4. The Notification Service shall 通知の対象を、info-feed が許可を確認して取得した情報源の項目だけに限る
5. The Notification Service shall Xおよびその他のSNSの投稿や情報を、監視・取得・保存・転載しない
6. The Notification Service shall すべての通知メールに、送信者(運営者)を特定できる表示と、配信停止の方法を記載する
7. The Notification Service shall 通知メールの送信元を、運営者が管理するメールアドレスにする
8. The Notification Service shall メールの宛先として、ユーザーがサイトに登録したメールアドレス以外を使わない
9. The Notification Service shall メールの本文に、大場花菜さんの私的な情報や、誤解を招く表現を、独自に追加しない
10. The Notification Service shall 通知の送信の実績(送信日時、対象の項目、成功・失敗)を、ユーザーのメールアドレスを必要以上に残さない形で、運営者が確認できるように記録する
11. The Notification Service shall メールの送信を開始する前に確認すべき事項(送信元の認証、送信の上限の引き上げ申請、配信停止の動作確認)を、運営者向けの文書に記載する
12. The Notification Service shall 通知を受け取るメールアドレスや通知設定を、本機能以外の目的に利用しない
