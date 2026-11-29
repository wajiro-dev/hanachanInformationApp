# Requirements Document

## Project Description (Input)
後続機能(認証・情報一覧・通知・AIチャット)を載せる共通の実行基盤。TypeScript の Web アプリを Docker イメージとしてローカルで動かし、同じイメージを AWS CDK で AWS(Lambda コンテナ + CloudFront + HTTPS)にデプロイできるようにする。

- **誰の課題か**: 後続4仕様を実装する開発者(共通の実行基盤がない)
- **現状**: 空のリポジトリ(cc-sdd のみ導入済み)
- **変えたいこと**: Docker でローカル実行でき、CDK で AWS に公開できる最小の土台を用意する

詳細は `brief.md` を参照。

## Requirements
<!-- Will be generated in /kiro-spec-requirements phase -->
