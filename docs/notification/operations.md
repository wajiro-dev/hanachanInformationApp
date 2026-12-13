# 新着通知(new-post-notification)運営者向けガイド

NEWS の新着と、その日(日本時間)の SCHEDULE の予定を、通知を ON にしているユーザーへメール(Amazon SES)で送る機能の運用手順。**通知は既定で無効**で、運営者が下の「送信開始前の確認事項」を終えて明示的に有効にするまで、メールは一切送られない。

## しくみ

- 毎朝 **日本時間の 7 時に 1 回だけ**、定期ジョブ(`hanachan-<stage>-notification-detector`)が起動する(EventBridge の `cron(0 22 * * ? *)`。実行時刻は固定で、CDK コンテキストでは変えない)
- ジョブは、info-feed が保持している取得結果(feed テーブル)**だけ**を読んで、新着を検知する。公式サイトや SNS へは直接アクセスしない。feed の自動取得(`feed/auto-fetch-enabled`)が無効のときは、何も検知しない
- 送るのは、NEWS の新着(前回の 7 時以降に検知したものすべて)と、**日付が今日の予定**。項目 1 件につき 1 通。7 時より後に追加された当日の予定は、その日は通知されない
- NEWS は、取得から 48 時間を超えたものは送らず、記録だけ残す。予定は、日付が当日を過ぎたら送らない
- 運用開始時(最初の実行)に既に取得済みの NEWS は、検知済みとして記録するだけで通知しない。当日の予定は、運用開始日でも通知される
- 1 回の実行で送るのは最大 200 通。送信の間隔は 1 秒(`SEND_INTERVAL_MS`)。残りの NEWS は翌朝に続きを送る(予定は当日限りで、翌日には送らない)
- 同じ新着を同じユーザーへ二度送らない。同じ日に再実行されても、記録の条件付き書き込みで二重送信しない

## 導入前から登録済みのユーザー

導入前に登録済みのユーザーは、導入後の**最初のアクセスで、通知が ON の状態で自動登録**され、通知設定画面(`/notifications`)へ 1 度だけ転送されて案内が表示される。OFF にしたいユーザーは、その画面のボタン、またはメールの配信停止リンクで OFF にできる。

- 導入後に検知した新着だけが対象になる。ON にした時刻より前の新着、OFF の間の新着は、ON にしてもさかのぼって送られない
- 最初にアクセスするまで(購読情報が作られるまで)は、通知は送られない

## 現在の状態(dev)

- SES の本番アクセスは承認済み(サンドボックス解除済み。24 時間の送信上限 50,000 通、1 秒あたり 14 通)。承認前の注意(検証済みの宛先にしか届かない)は、新しい環境(別アカウントや別リージョン)を作るときだけ当てはまる
- 送信元は独自ドメイン(`noreply@dev.hanachan-info.com`)に切り替え済み。DKIM、MAIL FROM、DMARC の認証済みで、通知メールは受信箱に届くことを確認済み。切り替えの手順は [`docs/domain/operations.md`](../domain/operations.md) を参照
- 1 回の実行の上限(200 通)と送信間隔(1 秒)は、承認後も既定のまま。利用者が増えたら、送信間隔(`SEND_INTERVAL_MS`)を下げられる

## 送信開始前の確認事項(チェックリスト)

- [ ] **送信元の認証**: 送信元アドレス(またはドメイン)を SES で認証した(SES の「Verified identities」。独自ドメインの場合は DKIM / SPF / DMARC も設定する)
- [ ] **本番アクセスの申請**: SES はサンドボックスで始まり、**認証済みの宛先にしか送れない**。登録ユーザーへ送るには、本番アクセス(サンドボックスの解除)を申請して承認を受ける
- [ ] **送信上限の確認**: SES のクォータ(1 日の送信数、1 秒あたりの送信数)を確認した。ユーザー数が 1 日の上限を超えないこと。サンドボックスの既定(1 日 200 通、1 秒 1 通)に合わせて、1 回の実行は 200 通・1 秒間隔にしている
- [ ] **連絡先の設定**: メール本文に載せる運営者の連絡先を設定した(下記 `notification/contact`)
- [ ] **署名の秘密の設定**: 配信停止リンクの署名に使う秘密を設定した(下記 `notification/unsubscribe-secret`)
- [ ] **配信停止の動作確認**: 自分宛てに 1 通送り、メール内の配信停止リンクを開いて、確認画面が表示されること、ボタンを押すと停止されること(通知設定画面で OFF になること)を確認した。メールソフトによっては、リンクを開くだけでは停止されない(確認画面で止まる)ことも確認する
- [ ] feed の自動取得を有効にしてよい状態である([`docs/feed/operations.md`](../feed/operations.md) のチェックリストを終えている)
- [ ] 送信元アドレスが `sesFromEmail` と同じで、デプロイ先のリージョンと SES のリージョンが同じである

## デプロイ

```bash
cd infra
npx cdk deploy --all -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com \
  -c sesFromEmail=noreply@example.com
```

- `--all` で、依存関係に沿ってデプロイされる。順序は Foundation → Feed → Notification(Notification は Foundation と Feed に依存する。逆の依存はない)
- **`sesFromEmail` を指定しないと、定期ジョブとイベント受信の関数は作られず、通知テーブルだけが作られる**(Web の購読情報の保存先として必要なため)。送信を始めるときに指定してデプロイし直す
- `sesFromEmail` は、認証の確認メールの送信元(Cognito)と同じ値を使う。`sesRegion` を指定するときは、デプロイ先のリージョンと同じにする。**違うとデプロイ時にエラーになる**(バウンス・苦情のイベントは送信用のリージョンのバスにだけ届くため、別リージョンは扱わない)
- 作られるもの: DynamoDB テーブル `hanachan-<stage>-notification`(TTL と未送信用の疎なインデックス)、定期ジョブ、SES 設定セット `hanachan-<stage>-notification`、バウンス・苦情の受信ルールと関数(`hanachan-<stage>-notification-delivery-events`)
- Foundation を先に更新すると、通知スタックのデプロイまで、Web の初回登録が失敗して警告ログ(`notification.subscriber.ensure_failed`)が出る。画面の表示は続く

## 通知の有効化・無効化

切り替えは SSM Parameter Store のパラメータで行う。定期ジョブは**実行のたびに読み直す**(キャッシュしない)ため、再デプロイは不要。`<stage>` は `dev` または `prod`。

| パラメータ名                                  | 種類         | 値                                      | 役割                                                                                   |
| --------------------------------------------- | ------------ | --------------------------------------- | -------------------------------------------------------------------------------------- |
| `/hanachan/<stage>/notification/enabled`      | String       | `true`                                  | **`true` のときだけ有効**。それ以外、未設定、読み取りエラーはすべて無効(feed も SES も触らない) |
| `/hanachan/<stage>/notification/contact`      | String       | メールアドレス、URL など                | メール本文に載せる運営者の連絡先。未設定・空白だけなら送らない                         |
| `/hanachan/<stage>/notification/unsubscribe-secret` | SecureString | 十分に長いランダムな文字列              | 配信停止リンクの署名の秘密。未設定・空なら送らない。リポジトリに入れない               |

### 有効化

```bash
# 1. 連絡先と署名の秘密を設定する(先に設定する)
aws ssm put-parameter --name /hanachan/dev/notification/contact \
  --type String --value 'you@example.com' --overwrite
aws ssm put-parameter --name /hanachan/dev/notification/unsubscribe-secret \
  --type SecureString --value "$(openssl rand -base64 48)" --overwrite

# 2. 通知を有効にする
aws ssm put-parameter --name /hanachan/dev/notification/enabled \
  --type String --value true --overwrite
```

- 有効になるのは、次の定期実行(または手動実行)から
- **署名の秘密を変えると、過去に送ったメールの配信停止リンクはすべて無効になる**(リンクを開くと「リンクが無効です。ログインして通知設定から OFF にできます」と案内される)。変えるのは、漏えいが疑われるときだけにする

### 無効化

```bash
aws ssm put-parameter --name /hanachan/dev/notification/enabled \
  --type String --value false --overwrite
# またはパラメータを削除する(削除しても無効になる)
aws ssm delete-parameter --name /hanachan/dev/notification/enabled
```

- 次の実行から、feed も SES も触らずに終了する。無効の間に追加された新着は、有効にしたあとに**さかのぼって送られることはない**(古い NEWS は 48 時間の上限で、予定は当日限りで、送られずに記録される)
- 検知は有効のときだけ行う。無効の間に取得された NEWS は、再有効化後の最初の実行で「新着」として検知されうるが、取得から 48 時間を超えていれば送られない

## 手動実行

次の定期実行を待たずに確認したいときは、定期ジョブを直接呼ぶ。

```bash
aws lambda invoke --function-name hanachan-dev-notification-detector --payload '{}' \
  --cli-binary-format raw-in-base64-out /tmp/notification-out.json && cat /tmp/notification-out.json
```

- 応答に `FunctionError` がなければ正常終了。結果は次節のログで確認する
- 同じ日に何度実行しても、送信済みのユーザーへは再送されない。ただし、手動実行は 7 時以外にも**今日の予定を送る**ので、本番では注意する
- 通知が無効、または連絡先・署名の秘密がないときは、何も送らずに終了する

## ログの見方

CloudWatch Logs のロググループ `/aws/lambda/hanachan-<stage>-notification-detector`(保持 30 日)に JSON で出る。キー `event` がイベント名。**メールアドレスは記録されない**(ユーザー識別子とイベント識別子だけ)。

| `event`                             | レベル | 意味と対処                                                                                                                      |
| ----------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `notification.run`                  | info   | 1 回の実行の要約(`status`、`detected`、`expired`、`sent`、`retry`、`failed`、`gaveUp`、`done`、打ち切りの理由 `stopReason`)。`status: disabled` は無効または設定不足 |
| `notification.event.detected`       | info   | 新着を検知した(`eventId`、`source`)                                                                                             |
| `notification.event.expired`        | info   | 古い NEWS、または当日を過ぎた予定を、送らずに期限切れにした                                                                     |
| `notification.delivery.sent`        | info   | 送信した(`userId`、`eventId`)                                                                                                   |
| `notification.delivery.retry`       | warn   | 送れなかった。SES の上限超過・アカウントの問題では、その実行の送信をやめて翌朝に続きを送る(`reason`)。一時的な失敗は翌朝に再試行される |
| `notification.delivery.failed`      | warn   | 宛先の拒否などの恒久的な失敗。そのユーザーへは再送しない。バウンスなら、下記のイベント受信が宛先不達にする                      |
| `notification.delivery.gave_up`     | warn   | 試行の上限(実行内 3 回、NEWS は通算 6 回)を超えて諦めた。SCHEDULE は当日限りのため、実行内の再試行が尽きたら諦める             |
| `notification.delivery.error`       | error  | 想定外の例外。そのユーザーだけ飛ばして続ける。内容を確認する                                                                    |

`stopReason` が `throttled` のときは SES の送信上限(またはアカウントの停止)に当たっている。SES のクォータとアカウントの状態を確認する。`send_limit` は 1 回の実行の上限(200 通)、`time` は実行時間の上限で、残りは翌朝に回る。

イベント受信(`/aws/lambda/hanachan-<stage>-notification-delivery-events`)と Web(`hanachan-<stage>-app`)のログ:

| `event`                                  | 意味と対処                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `notification.deliverability.blocked`    | 恒久的なバウンス、または苦情を受けて、そのユーザーを宛先不達にした。以降は送らない。メールアドレスが変わると戻る |
| `notification.deliverability.unreadable` | SES のイベントからユーザーのタグを読めず、無視した。設定セットとタグを確認する                              |
| `notification.subscriber.created`        | 初回アクセスで購読情報を ON で作った                                                                        |
| `notification.subscriber.ensure_failed`  | 初回登録に失敗した(画面の表示は続く)。通知テーブルと Web の権限を確認する                                   |
| `notification.settings.changed`          | ユーザーが通知の ON/OFF を変えた                                                                            |
| `notification.unsubscribe`               | 配信停止リンクから OFF になった                                                                             |

### 検索例

CloudWatch Logs Insights(定期ジョブのロググループを選ぶ):

```
fields @timestamp, event, status, detected, expired, sent, retry, failed, gaveUp, done, stopReason
| filter event = "notification.run"
| sort @timestamp desc
| limit 30
```

```
fields @timestamp, event, userId, eventId, reason
| filter event in ["notification.delivery.retry", "notification.delivery.failed", "notification.delivery.gave_up", "notification.delivery.error"]
| sort @timestamp desc
```

毎朝何も出ない(`notification.run` が `disabled`)ときは、SSM の `notification/enabled`、`contact`、`unsubscribe-secret` の 3 つがそろっているかを確認する。`detected` が 0 のままなら、feed の自動取得が有効か、feed の取得結果が更新されているかを確認する。

## 送信しないもの・送信の範囲

- メールは、ユーザー本人がログインに使ったメールアドレスだけに、1 通につき 1 宛先で送る(CC・BCC なし)。他の目的には使わない
- 本文は、項目のタイトル・日付・カテゴリ・公式サイト上の元ページへのリンクと、非公式のファンサイトである旨・出典・配信停止リンク・運営者の連絡先だけ。公式サイトの本文や画像、私的な情報は含めない
- X などの SNS は監視も取得も保存もしない
