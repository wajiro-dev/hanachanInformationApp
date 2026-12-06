# 新着情報(info-feed)運営者向けガイド

公式サイト(`equal-love.jp`)の NEWS と SCHEDULE から、大場花菜さんに関する新着項目を定期取得して表示する機能の運用手順。**自動取得は既定で無効**で、運営者が明示的に有効にするまで公式サイトへは一切アクセスしない。

## 運用前提(個人利用に限る)

- 自動取得を有効にしてよいのは、**運営者の個人利用の範囲**に限る。ログインできるのは運営者が許可した利用者だけ、という前提で使う
- サイトを一般に公開する、第三者へ共有する、収益化する場合は、公式サイト側の許可を得るか、自動取得を無効にする
- 取得するのは**タイトル・日付・カテゴリ・元ページへのリンクだけ**。本文と画像は取得も保存もしない。X などの SNS は取得しない
- 取得できない・無効のときは、画面に公式サイトの NEWS / SCHEDULE へのリンクだけが表示される

## 情報源ごとの利用条件

有効化の前に、運営者が各行を確認して記録する。「確認結果」欄は運営者が埋める(このリポジトリには、利用規約の判断結果は含まれない)。

| 情報源   | 取得する URL                    | 取得する内容                             | robots.txt(調査時点の記録)                                                              | 利用規約の確認結果 |
| -------- | ------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- | ------------------ |
| NEWS     | `https://equal-love.jp/news`    | タイトル、日付、カテゴリ、詳細ページ URL | `User-agent: *` のみで禁止規則なし(2026-12-06 に確認。`/news` は `/news/` へ 301 転送) | (運営者が記入)     |
| SCHEDULE | `https://equal-love.jp/schedule` | タイトル、日付、カテゴリ、詳細ページ URL | 同上                                                                                    | (運営者が記入)     |

robots.txt は変わりうるため、調査時点の記録を信用せず、有効化の直前にも確認する。

## 有効化前の確認事項(チェックリスト)

- [ ] 公式サイトの利用規約を読み、定期的な自動取得と、タイトル・日付・カテゴリ・リンクの表示が許されているか確認した(結果を上の表に記録した)
- [ ] `https://equal-love.jp/robots.txt` を開き、`/news` と `/schedule` を禁止する規則がないことを確認した
- [ ] 公開範囲が個人利用に限られている(利用者が運営者本人または許可した身内だけ)ことを確認した。公開・共有する場合は、許可を得たか、無効のままにする
- [ ] 連絡先(次節)を用意した。取得のたびに公式サイトへ送られても問題ない連絡先であることを確認した

## デプロイ順と構成

```bash
cd infra
npx cdk deploy --all -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com
```

- `--all` で、依存関係に沿ってデプロイされる。新着情報(`HanachanFeed-<stage>`)は基盤(`HanachanFoundation-<stage>`)に依存するため、基盤より後になる(認証には依存しない)。Feed だけを更新するときは `npx cdk deploy HanachanFeed-dev -c stage=dev` のように指定する(スタック名は `HanachanFeed-<stage>`)
- DynamoDB テーブル: `hanachan-<stage>-feed`。項目は TTL(属性 `expiresAt`)で **30 日**後に削除される
- 収集 Lambda: `hanachan-<stage>-feed-collector`(256MB、タイムアウト 60 秒)。EventBridge の `rate` で定期実行される
- ロググループ: `/aws/lambda/hanachan-<stage>-feed-collector`
- 収集 Lambda が読める SSM は `/hanachan/<stage>/feed/*` だけ

### 取得間隔

CDK コンテキスト `feedIntervalHours`(整数、**6〜24**、未指定は 6)で決まる。範囲外はデプロイ時にエラーになる。1 日あたりの取得は最大 4 回。

```bash
cd infra
npx cdk deploy --all -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com -c feedIntervalHours=12
```

加えて、収集 Lambda 自身が次の保護を持つ(間隔の設定を誤っても、手動で何度実行しても働く)。

- **最小試行間隔**: 最後の試行から 6 時間 − 5 分に満たない場合、その情報源は取得せず、何も記録せずに飛ばす
- **バックオフ**: 失敗(取得失敗、0 件解析)が続くと、次の試行まで `6 時間 × 2^連続失敗回数`(上限 24 時間)待つ。成功すると解除される
- robots.txt で禁止された情報源は、取得せずに状態を `robots_blocked` として記録する(禁止が解けた次の実行で再開する)

## 自動取得の有効化・無効化

切り替えは SSM Parameter Store のパラメータで行う。収集 Lambda は**実行のたびに読み直す**(キャッシュしない)ため、再デプロイは不要。`<stage>` は `dev` または `prod`。

| パラメータ名                              | 値                                      | 役割                                                                   |
| ----------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| `/hanachan/<stage>/feed/auto-fetch-enabled` | `true`                                  | **`true` のときだけ有効**。それ以外、未設定、読み取りエラーはすべて無効 |
| `/hanachan/<stage>/feed/contact`          | メールアドレス、`mailto:` や URL など   | 取得の User-Agent に入れる運営者の連絡先。未設定・空白だけなら取得しない |

### 有効化

```bash
# 1. 連絡先を設定する(先に設定する)
aws ssm put-parameter --name /hanachan/dev/feed/contact \
  --type String --value 'mailto:you@example.com' --overwrite

# 2. 自動取得を有効にする
aws ssm put-parameter --name /hanachan/dev/feed/auto-fetch-enabled \
  --type String --value true --overwrite
```

- 連絡先は `hanachan-fan-site-feed/1.0 (+<連絡先>)` の形で User-Agent に入る。例: `hanachan-fan-site-feed/1.0 (+mailto:you@example.com)`
- 連絡先がないまま有効にしても、取得は行われない(ログに `feed.contact.missing` が出る)
- 有効になるのは、次の定期実行(または手動実行)からになる

### 無効化

```bash
aws ssm put-parameter --name /hanachan/dev/feed/auto-fetch-enabled \
  --type String --value false --overwrite
# またはパラメータを削除する(削除しても無効になる)
aws ssm delete-parameter --name /hanachan/dev/feed/auto-fetch-enabled
```

- **取得は次の実行から即座に止まる**。以降、公式サイトへはアクセスしない
- 画面に反映されるのは次回の収集実行のとき(最大で取得間隔の分)。それまでは保持済みの結果が表示される。すぐ反映したいときは「手動実行」を使う
- 保持済みの項目は、TTL(30 日)で消えるまで残る。止めたい理由が権利の問題のときは、テーブルの項目を運営者が削除する

## 手動実行

次の定期実行を待たずに確認したいときは、収集 Lambda を直接呼ぶ。

```bash
aws lambda invoke --function-name hanachan-dev-feed-collector --payload '{}' \
  --cli-binary-format raw-in-base64-out /tmp/feed-out.json && cat /tmp/feed-out.json
```

- 応答に `FunctionError` がなければ正常終了。結果は次節のログで確認する
- **最小試行間隔(約 6 時間)とバックオフの保護は手動実行にも働く**。直近に試行した情報源は飛ばされる(ログも出ない)ため、「何も起きない」ように見えても故障ではない。続けて試したいときは、間隔が過ぎるまで待つ
- 無効のとき(未設定を含む)に実行すると、公式サイトへアクセスせず、無効の状態を記録して終了する

## ログの見方

CloudWatch Logs のロググループ `/aws/lambda/hanachan-<stage>-feed-collector`(保持 30 日)に、JSON で出る。ログのキーは `msg` に入る。

| `msg`                   | レベル | 意味と対処                                                                                                                                                         |
| ----------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `feed.fetch.ok`         | info   | 取得成功。`source`、`fetched`(読めた件数)、`target`(対象として保存した件数)、`excluded`(対象外の件数)                                                           |
| `feed.fetch.failed`     | warn / error | 取得失敗(`reason`、`status`)。`error` は想定外の例外。連続すると間隔が延びる(バックオフ)                                                                    |
| `feed.parse.empty`      | warn   | 0 件解析。公式サイトの HTML の形式が変わった可能性。`unreadable` が多ければ形式変更。下記「形式変更の対処」を参照                                                   |
| `feed.item.unreadable`  | info   | 項目のタイトル・日付・リンクのいずれかを読めず、その項目を表示しなかった。`reason` と `hint` を見る                                                                |
| `feed.robots.blocked`   | warn   | robots.txt が取得を禁止している。取得しない。公式サイトの意向なので、有効のままにせず運営者が判断する                                                              |
| `feed.contact.missing`  | warn   | 有効だが連絡先が未設定。`feed/contact` を設定する                                                                                                                  |
| `feed.flag.read_failed` | warn   | 有効・無効の設定を SSM から読めなかった。安全側で無効として扱われる。権限と SSM の状態を確認する                                                                   |
| `feed.state.write_failed` | error | 失敗の状態を DynamoDB に書けなかった。テーブルと権限を確認する                                                                                                    |

画面側(Web アプリ)の読み取り失敗は、Web アプリのロググループに `feed.read.failed` で出る。

### 検索例

CloudWatch Logs Insights(ロググループ `/aws/lambda/hanachan-dev-feed-collector` を選ぶ):

```
fields @timestamp, msg, source, fetched, target, excluded, reason, status
| filter msg like /^feed\./
| sort @timestamp desc
| limit 50
```

```
fields @timestamp, msg, source, reason
| filter msg in ["feed.fetch.failed", "feed.parse.empty", "feed.robots.blocked", "feed.contact.missing", "feed.flag.read_failed"]
| sort @timestamp desc
```

AWS CLI:

```bash
aws logs filter-log-events --log-group-name /aws/lambda/hanachan-dev-feed-collector \
  --filter-pattern '"feed.fetch.failed"' --start-time $(($(date +%s) - 86400))000
```

実行のたびに何も出ない場合は、無効のままか、間隔保護で飛ばされている(無効のときは意図してログを出さない)。まず SSM の `auto-fetch-enabled` が `true` か、直近の試行から約 6 時間が経ったかを確認する。

### 形式変更の対処(0 件解析)

1. `feed.parse.empty` と `feed.item.unreadable` の `reason` と `hint` を確認し、公式サイトの該当ページを開いて HTML の構造が変わっていないか見る
2. 変わっていれば、`app/src/feed/collector/news-adapter.ts` / `schedule-adapter.ts` の解析を直してデプロイする。直るまで、保持済みの結果が最終取得日時付きで表示され続け、画面は壊れない
3. 急いで止めたいときは「無効化」を行う。バックオフにより、失敗中も取得の頻度は自動で下がる

## ローカル(docker compose)での動作

`docker compose up --build` のローカルモードでは、AWS にも公式サイトにも接続しない。NEWS と SCHEDULE の画面には、**架空の例示項目**(`app/src/feed/memory-store.ts`)が出るだけで、実際の取得は行われない。実在の情報ではない。収集 Lambda の動作確認は AWS 上(dev)で行う。
