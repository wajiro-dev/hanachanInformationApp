# Research & Design Decisions

## Summary
- **Feature**: `info-feed`
- **Discovery Scope**: Extension(既存の `FeatureModule` / `ServiceDefinition` / CDK スタック構成への追加)。ただし外部サイトの取得を含むため、情報源の構造調査は個別に実施した(軽量な発見プロセス + 情報源の実地確認)
- **Key Findings**:
  - 公式サイト(equal-love.jp)の NEWS と SCHEDULE は、JavaScript なしでもサーバー描画の HTML に項目が含まれる。ヘッドレスブラウザは不要で、HTTP GET と HTML パーサーで足りる
  - NEWS は `ul.infoList li a[href=/news/detail/{id}]` に、カテゴリ・日付(`YYYY.MM.DD`)・タイトルがある。SCHEDULE は月カレンダーで、各項目の日付は項目内になく、所属する日セルの番号と見出しの年月から導く必要がある
  - 対象表記は項目タイトルの末尾などの「※大場花菜、山本杏奈」「※＝LOVE」の形式。全角・半角の揺れ(`＝` と `=`)があるため、正規化して比較する
  - `robots.txt` は `User-agent: *` のみで禁止規則なし(2026-12-06 確認)。`/news` は `/news/` へ 301 で転送される
  - 既存の基盤は、Web アプリ(Lambda コンテナ)の実行ロールを `FoundationStack` が持ち、認証スタックは基盤を一方向に参照する。同じ形で `FeedStack` を追加できる

## Research Log

### 公式サイトの HTML 構造(NEWS)
- **Context**: 取得方式(HTTP + パーサー / ブラウザ実行)と、読み取れる項目の確認
- **Sources Consulted**: `https://equal-love.jp/news/` の HTML(1回の GET、個人調査)
- **Findings**:
  - 項目は `<ul class="infoList"><li><a href="/news/detail/12522" class="clearfix">` の中にある
  - `p.date` に `<span class="catN">カテゴリ名</span>2026.12.05<span class="new">NEW</span>`、`p.tit` にタイトル
  - 一覧は無限スクロール(`?page=2`)だが、新着の検知には先頭ページ(10件程度)だけで足りる
  - `/news` は 301 で `/news/` へ転送される
- **Implications**: 取得対象は `/news/` と `/schedule` の2リクエストのみ。リンク先は `/news/detail/{数字}` の形式だけを許可すれば、リンク注入を避けられる

### 公式サイトの HTML 構造(SCHEDULE)
- **Context**: SCHEDULE の項目に日付があるかの確認
- **Sources Consulted**: `https://equal-love.jp/schedule` の HTML
- **Findings**:
  - 月カレンダー(`.calendarHeader .year` / `.month`、`.calendarBody .cell > span.date` と、その中の `a[href=/schedule/detail/{id}]`、`span.cat`、`span.tit`)
  - 既定表示は当月。前後の月は JavaScript の `send('calender', year, month)` で `/schedule/calender/{year}/{month}/` に遷移する
  - 項目自体には日付がなく、日セルの番号が日付になる
- **Implications**: SCHEDULE の日付は「見出しの年月 + セルの日」から組み立て、実在する日付かを検証する。取得は当月のみ(1回)とする。月をまたぐ予定は次回以降の取得で当月に入った時点で反映される。当月の予定には未来日の予定も含まれる

### 対象表記
- **Context**: 要件 2.4〜2.8 の判定規則の具体化
- **Findings**: 実例は `…※＝LOVE`、`…※齋藤樹愛羅`、`…　※大場花菜、山本杏奈`(全角空白あり)、`※` なし(例: `ニッポン放送「＝LOVEのイコラフ」`)。区切りは読点 `、`
- **Implications**: 「※」の最初の出現位置より後ろを対象表記とし、NFKC 正規化(`＝` → `=`)した上で `、` `,` `・` `/` 空白で分割し、トークンの完全一致で判定する。他メンバー名に「大場花菜」を含む語はなく、部分一致は使わない

### ライブラリの選定
- **Context**: HTML の解析、robots.txt の解釈、DynamoDB の操作
- **Sources Consulted**: npm レジストリ(`cheerio` 1.2.0 / `robots-parser` 3.1.2 / `@aws-sdk/*` 3.1174.0)
- **Findings**: `cheerio` は Node.js 20.18.1 以上で動作し、jQuery 互換のセレクターで HTML を解析できる。`robots-parser` は小さく、RFC 9309 の主要規則に対応している。AWS SDK は既存の `@aws-sdk/client-ssm` に合わせて 3.1174.0 に固定する(公開から7日以上経過)
- **Implications**: 正規表現での HTML 解析は壊れやすいため `cheerio` を採用する。robots.txt の解釈は自作せず `robots-parser` を採用する

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A. 表示時にオンデマンドで取得 + キャッシュ | 画面表示のたびに期限切れなら取得 | 構成が単純 | ユーザー操作で外部サイトへアクセスが発生する(要件 4.1 に反する)。同時アクセスで重複取得が起きる | 不採用 |
| B. 定期収集 Lambda + DynamoDB + 読み取り専用の表示 | EventBridge で収集し、Web は DynamoDB を読むだけ | アクセス回数が運営者の設定で決まる。表示が外部サイトに依存しない。読み取りと書き込みの権限を分けられる | スタックと Lambda が1つ増える | 採用。steering の構成(EventBridge ─ Lambda)と一致 |
| C. Web アプリの Lambda 内でタイマー実行 | アプリ内スケジューラ | Lambda 追加なし | Lambda はリクエスト外で停止するため成立しない | 不採用 |

## Design Decisions

### Decision: 収集と表示を分け、DynamoDB を境界にする
- **Context**: 要件 4.1(表示時に外部アクセスしない)、4.2(1日4回まで)
- **Alternatives Considered**: A / B / C(上表)
- **Selected Approach**: 収集 Lambda だけが書き込み、Web アプリは読み取りのみ。両者の契約は `FeedItem` と `SourceState` の型と、テーブルのキー設計
- **Rationale**: 取得頻度を表示負荷から切り離せる。new-post-notification も同じ読み取り契約で新着を検知できる
- **Trade-offs**: スタックが増える。代わりに IAM を最小権限にできる
- **Follow-up**: 通知側が `firstSeenAt` を使う前提を契約に含めた。契約変更は再検証の契機とする

### Decision: 自動取得の有効・無効は SSM パラメーターで切り替え、既定は無効
- **Context**: 要件 5.1〜5.3。許可が得られていない情報源のため、フェイルクローズにする
- **Selected Approach**: `{secretsPrefix}feed/auto-fetch-enabled` が文字列 `true` のときだけ取得する。値の欠落、読み取り失敗、`true` 以外はすべて無効扱い。収集 Lambda は実行のたびにキャッシュなしで読み、結果を DynamoDB の `META#gate` に書く。Web アプリは SSM を読まず、`META#gate` から画面の状態を決める
- **Rationale**: 既存の `/hanachan/{stage}/` 配下の IAM をそのまま使え、再デプロイなしで切り替えられる。Web 側の SSM 読み取りとキャッシュの不整合を避けられる
- **Trade-offs**: 無効化が画面に反映されるのは次回の収集実行時になる(最大で取得間隔の分)。取得自体は即時に止まる(次回実行から)

### Decision: 連絡先識別情報は SSM パラメーターで運営者が設定する
- **Context**: 要件 4.4(User-Agent に連絡先を含める)
- **Selected Approach**: `{secretsPrefix}feed/contact`(URL またはメールアドレス)が未設定なら、取得を行わない。リポジトリには連絡先を入れない
- **Rationale**: 個人の連絡先をコードに含めない(steering のセキュリティ方針)

### Decision: 取得間隔の上限保護を二重にする
- **Context**: 要件 4.2、6.5
- **Selected Approach**: (1) CDK のコンテキスト `feedIntervalHours`(既定6、下限6、上限24)で EventBridge の `rate` を決める。(2) 収集 Lambda は、最後の試行から `6時間 - 5分` 未満なら取得せず終了する。(3) 連続失敗時は `次回試行 = 最終試行 + 間隔 × 2^失敗回数`(上限24時間)とし、それまで取得しない
- **Rationale**: 手動実行や EventBridge の再配信があっても、1日4回を超えない

### Decision: 日付は ISO 日付文字列(`YYYY-MM-DD`)で保持する
- **Context**: 要件 2.2、3.1
- **Rationale**: 時刻情報は公式サイトの項目に含まれない。タイムゾーン変換による日付ずれを避けるため、日付だけを文字列で持つ。並べ替えは辞書順で足りる

### Decision: トップページは `FeedModule` が `/` を持つ
- **Context**: 要件 1.5。基盤の `createFoundationRoutes` が `/` を持っており、機能モジュールからは上書きできない
- **Selected Approach**: 基盤側の `/` を削除し、`feed` モジュールが `/` を提供する。非公式表示とアカウントバーは `views/top-page.ts` の共通レイアウトとして残す
- **Trade-offs**: 基盤のテスト(`GET /` の確認)を、feed モジュールを含む構成に移す必要がある

## Synthesis Outcomes
- **Generalization**: NEWS と SCHEDULE は「項目の一覧を HTML から読み取る」同じ問題。`SourceAdapter`(URL と `parse`)の単一インターフェースにし、調整の中心(取得、robots、フィルター、保存)は共通にする。拡張は実装範囲ではなく、インターフェースにとどめる
- **Build vs Adopt**: HTML 解析は `cheerio`、robots.txt は `robots-parser`、DynamoDB は AWS SDK、スケジュールは EventBridge、TTL は DynamoDB TTL を採用。対象表記の判定とバックオフ計算は要件固有のため自作
- **Simplification**: 取得対象は当月の SCHEDULE のみ。月送りと NEWS の複数ページ取得は行わない。DynamoDB Streams、GSI、ローカル用の収集実行機構は設けない。ローカルは固定の例示データを返すメモリ実装で足りる

## Risks & Mitigations
- 公式サイトの HTML 構造変更 — 項目0件は取得結果を更新せず記録(要件 6.4)。パーサーのテストに実 HTML 由来の最小フィクスチャを置く
- 対象表記の新しい形式(例: 「※全員」)で取りこぼす — 対象外として扱い、除外した項目の件数をログに出して運営者が気づけるようにする
- 権利者の許可が未取得 — 既定無効、運営者向け文書で個人利用の範囲に限る条件を明記(要件 5.4、5.5、7.6)
- 無効化の画面反映が最大1間隔遅れる — 取得は即時に止まる。文書に明記する

## References
- 公式サイト NEWS: https://equal-love.jp/news/ (HTML 構造の確認)
- 公式サイト SCHEDULE: https://equal-love.jp/schedule (同上)
- robots.txt: https://equal-love.jp/robots.txt (禁止規則なしを確認)
- cheerio(npm)/ robots-parser(npm)/ AWS SDK for JavaScript v3

## 設計変更の記録(画面の分割)
- **背景**: 当月のカレンダーを新着として混ぜると、月末の予定(例: 12/31)が「最新」として先頭に来てしまう。NEWS は過去の出来事、SCHEDULE は未来を含む予定で、並べ方が逆になる
- **決定**: NEWS 画面(`/news`、新しい順)と SCHEDULE 画面(`/schedule`、今日以降を今日に近い順)に分ける。`/` は `/news` へ 302。SCHEDULE の取得範囲は当月のみ(アクセス回数を増やさない)
- **トレードオフ**: 月末は今日以降の予定が少なくなる。画面に当月のみである旨を常時表示する。必要になれば翌月の取得を足せる(取得元の追加はアダプタの追加で足りる)
- **一般化**: `buildViewModel(snapshot, source, now)` を画面共通の関数にし、並べ替えと絞り込みだけを `source` で切り替える
