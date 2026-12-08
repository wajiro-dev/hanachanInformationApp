# Requirements Document

## Project Description (Input)
大場花菜さんの情報が各所に散らばっており、まとめて見られない(誰が困っているか: ファンであるログイン済みユーザー)。現状は情報一覧がなく、公式サイトにはRSSがなく、公式ブログは更新停止の可能性がある。変更後は、ログイン後に(取得可能なら)新着情報を一覧できるようにする。

- **アプローチ**: 自動取得は許可確認済みの情報源のみ、DynamoDB(TTL)でキャッシュ。
- **対象範囲(In)**: 情報一覧画面、許可された情報源の取得とキャッシュ
- **対象外(Out)**: SNSスクレイピング、画像/文章の転載、メール通知、認証、通知配信
- **上流**: platform-foundation, auth-cognito / **下流**: new-post-notification
- **制約**: 各情報源の規約・robots.txtを遵守。情報源の取得可否はrequirements段階で調査。

## Introduction
本仕様は、ログイン済みのユーザーが大場花菜さんに関する情報を確認できる「情報一覧」を定める。画面は、公式サイト(equal-love.jp)のNEWSから取得した新着情報を表示する「NEWS画面」と、SCHEDULEから取得した予定を、今日以降の直近のものから表示する「SCHEDULE画面」の2つに分ける。どちらも大場さんまたは＝LOVE全体に関する情報だけを表示する。

調査の結果、次の方針とする。
- 公式サイトにはRSSがなく、公式ブログ(Ameba)は2022年11月を最後に更新が止まっているため、新着の情報源は公式サイトのNEWSとSCHEDULEとする。取得するのはタイトル、日付、カテゴリ、リンク先のみとし、本文と画像は取得も保存もしない。
- 公式サイトの利用規約は確認できず、robots.txt は取得を禁止していない。権利者の許可は得ていないため、公式サイトからの自動取得は、運営者による個人利用の範囲に限る条件付きの機能とする。
- Xおよびその他のSNSからの自動取得(スクレイピングやRSS化サービスの利用を含む)は行わない。SNSの投稿の表示(埋め込みを含む)も、本仕様では扱わない。

## Boundary Context
- **In scope**: NEWS画面とSCHEDULE画面、公式サイトのNEWSとSCHEDULEからの取得と絞り込み、取得結果の保持と表示、取得失敗時の表示、非公式サイトである旨と出典の表示
- **Out of scope**: プロフィール表示、公式リンク集、Xの埋め込み(いずれも当面は設けない。新着の代替表示に含まれる公式サイトへのリンクを除く)、ログインとアクセス制御(auth-cognito)、新着のメール通知とその設定(new-post-notification)、AIチャット(ai-chatbot)、SNSからの自動取得、公式サイトの本文や画像の保存・転載、公式ブログ(Ameba)からの取得
- **Adjacent expectations**: 認証済みのユーザーだけがこの画面に到達できることを、auth-cognito が保証する前提とする。platform-foundation の実行環境と画面の土台を前提とする。new-post-notification は、本機能が保持する新着の取得結果を参照して新着を検知する前提とする。

## Requirements

### Requirement 1: NEWS画面とSCHEDULE画面の構成
**Objective:** As a ログイン済みのファン, I want 大場花菜さんの情報を1つの画面で見たい, so that 散らばった情報を探し回らずに済む

#### Acceptance Criteria
1. When ログイン済みのユーザーがNEWS画面を開いた, the Info Feed shall 新着情報(NEWS)を表示する
2. While ユーザーがログインしていない, the Info Feed shall NEWS画面とSCHEDULE画面の内容を表示しない
3. If NEWSまたは予定を表示できない, then the Info Feed shall 画面全体を壊さず、表示できない旨を示す
4. The Info Feed shall スマートフォンの画面幅でも、NEWS画面とSCHEDULE画面を読める配置で表示する
5. When ログイン済みのユーザーがサイトの最初のページ(トップ)を開いた, the Info Feed shall NEWS画面を表示する
6. The Info Feed shall NEWS画面とSCHEDULE画面の両方に、互いの画面へ移動できるリンクを表示する

### Requirement 2: 新着情報の取得元と絞り込み
**Objective:** As a ファン, I want 大場花菜さんと＝LOVE全体に関する新着だけを見たい, so that 他メンバー個人向けの情報に埋もれない

#### Acceptance Criteria
1. Where 公式サイトからの自動取得が有効である, the Info Feed shall 公式サイトのNEWSをNEWS画面の、SCHEDULEをSCHEDULE画面の取得元として扱う
2. When 公式サイトから新着を取得した, the Info Feed shall 各項目のタイトル、日付、カテゴリ、公式サイト上のリンク先だけを保持する
3. The Info Feed shall 公式サイトの項目の本文と画像を、取得も保存も表示もしない
4. When 取得した項目のタイトルに「※」で始まる対象表記があり、その対象に「大場花菜」が含まれる, the Info Feed shall その項目を新着情報の対象にする
5. When 取得した項目のタイトルに「※＝LOVE」の対象表記がある, the Info Feed shall その項目を新着情報の対象にする
6. When 取得した項目のタイトルに「※」の対象表記がない, the Info Feed shall その項目をグループ全体向けの情報として新着情報の対象にする
7. When 取得した項目の対象表記が、大場花菜さんも＝LOVE全体も含まない他メンバーのみである, the Info Feed shall その項目を新着情報の対象から除外する
8. The Info Feed shall 対象の判定を、「※」より後ろの表記だけで行い、タイトル本文中の名称は判定に用いない
9. If 項目の取得結果から、タイトル、日付、リンク先のいずれかを読み取れない, then the Info Feed shall その項目を新着情報として表示せず、運営者が確認できる形で記録する

### Requirement 3: NEWS画面の表示
**Objective:** As a ファン, I want 新着を日付順で見て元のページへ移動したい, so that 最新の出来事を確認して詳細を公式で読める

#### Acceptance Criteria
1. When NEWS画面が表示された, the Info Feed shall 絞り込み後のNEWSを、日付の新しいものから順に表示する
2. The Info Feed shall 各項目に、タイトル、日付、カテゴリ、公式サイト上の元ページへのリンクを表示する
3. When ユーザーが新着項目を選択した, the Info Feed shall 公式サイト上の元ページを、本アプリの画面を残したまま別のタブで表示する
4. The Info Feed shall NEWS画面に、出典が公式サイトであることと、直近の取得日時を表示する
5. The Info Feed shall 表示件数の上限を設け、上限を超える項目は古いものから表示しない
6. While 絞り込み後のNEWSが0件である, the Info Feed shall 該当する新着がない旨と、公式サイトのNEWSへのリンクを表示する
7. When 同じ公式サイトの項目を複数回取得した, the Info Feed shall リンク先が同じ項目を重複して表示しない

### Requirement 4: 取得の頻度と保持
**Objective:** As a 運営者, I want 公式サイトへのアクセスを最小限に抑えたい, so that 外部サイトに負荷をかけずに運用できる

#### Acceptance Criteria
1. When ユーザーがNEWS画面またはSCHEDULE画面を開いた, the Info Feed shall 公式サイトへアクセスせず、保持している取得結果だけで表示する
2. The Info Feed shall 公式サイトからの取得を、運営者が設定した間隔で定期的に行い、1日あたり4回を超えないようにする
3. The Info Feed shall 取得のたびに、公式サイトのNEWSとSCHEDULEそれぞれについて必要最小限の回数のアクセスだけを行う
4. The Info Feed shall 取得の要求に、運営者へ連絡できる識別情報を含める
5. The Info Feed shall 保持している取得結果を、一定期間が過ぎたら削除する
6. If 公式サイトのrobots.txtがこの取得を禁止する指示を含むようになった, then the Info Feed shall その対象の取得を行わない

### Requirement 5: 取得の有効・無効の切り替え
**Objective:** As a 運営者, I want 公式サイトからの自動取得を必要に応じて止めたい, so that 許可や規約の状況に合わせて運用できる

#### Acceptance Criteria
1. The Info Feed shall 公式サイトからの自動取得の有効・無効を、運営者が切り替えられるようにする
2. While 公式サイトからの自動取得が無効である, the Info Feed shall 公式サイトへアクセスせず、NEWS画面とSCHEDULE画面の表示区画に、公式サイトのNEWSとSCHEDULEへのリンクを表示する
3. When 運営者が自動取得を無効にした, the Info Feed shall 以降の取得を行わない
4. The Info Feed shall 自動取得の有効化を、運営者の個人利用の範囲に限る運用前提として文書化する
5. The Info Feed shall 自動取得を有効にする前に確認すべき事項(公式サイトの利用規約、robots.txt、公開範囲)を、運営者向けの文書に記載する

### Requirement 6: 取得失敗時の挙動
**Objective:** As a ファン, I want 取得に失敗しても画面を使い続けたい, so that 一部の不具合で全体が見られなくならない

#### Acceptance Criteria
1. If 公式サイトからの取得に失敗した, then the Info Feed shall 失敗を記録し、画面の表示には影響を与えない
2. If 公式サイトからの取得に失敗し、直近の成功した取得結果が残っている, then the Info Feed shall その結果を最終取得日時とともに表示する
3. If 公式サイトからの取得に失敗し、表示できる取得結果が残っていない, then the Info Feed shall 取得できていない旨と、表示中の画面に対応する公式サイトのページ(NEWS画面ならNEWS、SCHEDULE画面ならSCHEDULE)へのリンクを表示する
4. If 公式サイトの応答の形式が想定と異なり、項目を一つも読み取れない, then the Info Feed shall 取得結果を更新せず、運営者が確認できる形で記録する
5. When 取得に連続して失敗した, the Info Feed shall 取得の再試行間隔を広げ、短時間に繰り返しアクセスしない

### Requirement 7: コンテンツ方針と表記
**Objective:** As a サイト運営者, I want 権利と規約を守った表示にしたい, so that 実在の人物や外部サイトに迷惑をかけない

#### Acceptance Criteria
1. The Info Feed shall NEWS画面とSCHEDULE画面に、非公式のファンサイトであることを表示する
2. The Info Feed shall 取得した情報の出典(公式サイト)を、情報の近くに表示する
3. The Info Feed shall Xおよびその他のSNSから、投稿や情報を自動取得しない
4. The Info Feed shall 公式サイトの本文、画像、および他サイトの文章や画像を、転載しない
5. The Info Feed shall 大場花菜さんの私的な情報や、誤解を招く表現を、独自に追加しない
6. The Info Feed shall 情報源ごとの利用条件を、運営者が確認できる形で文書に記録する

### Requirement 8: SCHEDULE画面の表示
**Objective:** As a ファン, I want 今日以降の予定を、直近のものから順に見たい, so that 次に何があるかをすぐ確認できる

#### Acceptance Criteria
1. When SCHEDULE画面が表示された, the Info Feed shall 絞り込み後の予定のうち、今日(日本時間)以降の日付のものだけを、日付が今日に近いものから順に表示する
2. The Info Feed shall 今日より前の日付の予定を表示しない
3. The Info Feed shall 各項目に、タイトル、日付、カテゴリ、公式サイト上の元ページへのリンクを表示する
4. When ユーザーが予定の項目を選択した, the Info Feed shall 公式サイト上の元ページを、本アプリの画面を残したまま別のタブで表示する
5. The Info Feed shall SCHEDULE画面に、出典が公式サイトであることと、直近の取得日時を表示する
6. The Info Feed shall 表示件数の上限を設け、上限を超える項目は日付が今日から遠いものから表示しない
7. While 今日以降の予定が0件である, the Info Feed shall 該当する予定がない旨と、公式サイトのSCHEDULEへのリンクを表示する
8. The Info Feed shall SCHEDULEの取得範囲が当月分のみであり、翌月以降の予定を含まないことを、SCHEDULE画面に表示する
9. When 同じ公式サイトの予定を複数回取得した, the Info Feed shall リンク先が同じ項目を重複して表示しない
