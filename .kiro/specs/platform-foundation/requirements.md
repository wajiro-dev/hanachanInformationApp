# Requirements Document

## Introduction
後続の機能(認証、情報一覧、新着通知、AI チャット)を載せるための共通の実行基盤を用意する。開発者が1つのコンテナイメージをローカルで起動して動作確認でき、同じイメージを AWS 上に HTTPS で公開できることを目的とする。

## Boundary Context
- **In scope**: アプリの起動と最小の画面/応答、ローカル実行、外部サービスの接続先をローカル用の代替と実際の AWS で切り替える仕組み、AWS への再現可能なデプロイ、HTTPS での公開、運用に必要な最低限の可観測性と設定の取り扱い
- **Out of scope**: ログイン・認証、情報一覧、新着通知、AI チャットなどの業務機能、独自ドメインの取得と設定(公開直前に Route 53 を使って別途対応する予定。それまでは AWS が発行する公開 URL を HTTPS で使う)、本番運用の監視体制
- **Adjacent expectations**: 後続の各仕様は、本基盤が提供する起動方法、設定の渡し方、デプロイ手順の上に機能を追加できること。本基盤は後続機能の業務ロジックを持たない。個々の外部サービス(認証、データ保存、メール送信、AI)のローカル代替の具体は、各後続仕様が本基盤の切り替えの仕組みに沿って用意する。エミュレータで再現できない挙動は、開発用 AWS 環境で確認する前提とする認証は auth-cognito が担うため、本基盤の段階では全ページ認証必須の制約は適用しない

## Requirements

### Requirement 1: アプリの起動と最小応答
**Objective:** As a 開発者, I want 基盤アプリが起動して最小の応答を返すこと, so that 後続機能を載せる土台として動作を確認できる

#### Acceptance Criteria
1. When クライアントがトップページにアクセスした, the Foundation App shall 正常なレスポンスとして最小の画面(サイト名と非公式ファンサイトである旨)を返す
2. When クライアントがヘルスチェック用の経路にアクセスした, the Foundation App shall アプリが稼働中であることを示す正常応答を返す
3. If 存在しない経路にアクセスした, then the Foundation App shall 未検出であることを示すエラー応答を返す
4. If リクエスト処理中に予期しないエラーが発生した, then the Foundation App shall 内部情報を含まないエラー応答を返し、原因をログに記録する
5. The Foundation App shall 後続機能がルート(経路)を追加できる拡張点を提供する

### Requirement 2: コンテナイメージとローカル実行
**Objective:** As a 開発者, I want 1つのコンテナイメージをローカルで起動できること, so that AWS に依存せず開発と動作確認ができる

#### Acceptance Criteria
1. When 開発者が文書化された手順でローカル起動を実行した, the Foundation App shall 追加のインストール作業なしにローカルでアクセス可能な状態になる
2. The Foundation App shall ローカルとクラウドで同一のコンテナイメージから動作する
3. If 必須の設定値が不足したまま起動された, then the Foundation App shall 起動を中止し、不足している設定名を示すエラーを出力する
4. While ローカル用の代替が選択されている, the Foundation App shall クラウド上のリソースへの接続なしでトップページとヘルスチェックを応答する
5. The Foundation App shall 秘密情報をコンテナイメージやリポジトリに含めない

### Requirement 3: AWS への再現可能なデプロイ
**Objective:** As a 開発者, I want コードからインフラを定義して AWS にデプロイできること, so that 環境を再現可能に作成・更新・削除できる

#### Acceptance Criteria
1. When 開発者が文書化された手順でデプロイを実行した, the Deployment shall アプリを AWS 上に公開し、アクセス用の URL を出力する
2. When 同じ手順を同じ入力で再実行した, the Deployment shall 既存環境を壊さずに差分のみを反映する
3. When 開発者が環境の削除を実行した, the Deployment shall 作成したリソースを削除する
4. If デプロイ中にエラーが発生した, then the Deployment shall 失敗の原因を示し、環境を利用不能な中間状態のまま残さない
5. Where 開発用と本番用など複数の環境が必要な場合, the Deployment shall 環境名の指定により互いに影響しない環境を作成できる
6. The Deployment shall 各リソースに最小権限のアクセス権のみを付与する

### Requirement 4: HTTPS での公開
**Objective:** As a 利用者, I want 安全な接続でサイトにアクセスできること, so that 通信内容を第三者に読み取られない

#### Acceptance Criteria
1. When 利用者が公開 URL に HTTPS でアクセスした, the Foundation App shall トップページを応答する
2. When 利用者が HTTP でアクセスした, the Foundation App shall HTTPS へリダイレクトする
3. The Foundation App shall 公開経路を HTTPS のみで提供する
4. While アクセスが集中していない通常時, the Foundation App shall トップページを数秒以内に応答する
5. If 一定時間アクセスがなかった後に最初のアクセスが来た, then the Foundation App shall 起動待ちを経てもリクエストを失わずに応答する

### Requirement 5: 設定と秘密情報の取り扱い
**Objective:** As a 開発者, I want 環境ごとの設定と秘密情報を安全に渡せること, so that 後続機能が外部サービスの認証情報を安全に使える

#### Acceptance Criteria
1. The Foundation App shall 環境ごとに異なる設定値を、コードの変更なしに外部から与えられる
2. When 後続機能が秘密情報を必要とした, the Foundation App shall リポジトリに秘密情報を置かずに実行時に取得できる手段を提供する
3. If ログ出力の対象に秘密情報が含まれる可能性がある, then the Foundation App shall 秘密情報の値をログに出力しない
4. The Foundation App shall 必要な設定項目とその意味を文書として示す

### Requirement 6: 可観測性とコスト
**Objective:** As a 運用者, I want ログで稼働状況を確認でき、費用が想定内に収まること, so that 個人運営でも安心して公開できる

#### Acceptance Criteria
1. When リクエストを処理した, the Foundation App shall 日時、経路、結果の状態を含むログを記録する
2. If アプリがエラー応答を返した, then the Foundation App shall エラーの内容をログから特定できる形で記録する
3. While アクセスがない状態, the Deployment shall 常時稼働の課金が発生するリソースを作成しない
4. The Deployment shall 運用者が想定する月額費用の目安を文書で示す

### Requirement 7: 開発体験と品質確認
**Objective:** As a 開発者, I want 変更が壊れていないことを手元で確認できること, so that 後続機能を安心して追加できる

#### Acceptance Criteria
1. When 開発者がテストを実行した, the Foundation App shall トップページとヘルスチェックの正常系および未検出のエラー系を自動で検証する
2. When 開発者が静的検査と型検査を実行した, the Foundation App shall 違反の有無を結果として示す
3. If 検査またはテストが失敗した, then the Foundation App shall 失敗の箇所と内容を識別できる形で示す
4. The Foundation App shall 開発・テスト・デプロイの主要な手順を README に記載する

### Requirement 8: ローカルと AWS の接続先の切り替え
**Objective:** As a 開発者, I want 外部サービスの接続先をローカル用の代替と実際の AWS で切り替えられること, so that AWS に接続できない状況でも開発でき、必要なときに実環境で結合確認できる

#### Acceptance Criteria
1. Where ローカル用の代替が選択されている, the Foundation App shall 外部サービスへ接続せずに、代替の応答で動作する
2. Where 実際の AWS への接続が選択されている, the Foundation App shall 指定された開発用 AWS 環境のサービスに接続して動作する
3. When 開発者が接続先の選択を設定で変更した, the Foundation App shall コードの変更なしに次回の起動から新しい接続先で動作する
4. While 動作中, the Foundation App shall 現在の接続モード(ローカル代替または AWS)をログから確認できるようにする
5. If 実際の AWS への接続が選択されているが接続に必要な設定が不足している, then the Foundation App shall 起動を中止し、不足している設定名を示すエラーを出力する
6. If 本番環境でローカル用の代替が選択された, then the Foundation App shall 起動を中止し、本番ではローカル代替を使えない旨を出力する
7. The Foundation App shall 後続機能が外部サービスごとに、ローカル代替と AWS 実装を同じ切り替えの仕組みで登録できる拡張点を提供する
