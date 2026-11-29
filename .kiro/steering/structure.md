# Project Structure

platform-foundation の実装で具体化済み。後続仕様はこのパターンに沿って追加する。

## Organization Philosophy

機能(仕様)単位でモジュールを分ける feature-first 構成。1つのリポジトリにアプリとインフラ(CDK)を置く。仕様の境界(基盤、認証、情報一覧、通知、チャット)を、コードのモジュール境界に揃える。

## Directory Patterns

### Application
**Location**: `/app/`
**Purpose**: Web アプリ本体。共通基盤(`config`、`logging`、`services`、`http`、`views`)と、機能ごとのモジュール(`auth`、`feed`、`notification`、`chatbot`)
**Example**: `/app/src/feed/` に情報一覧のルート、サービス、情報源アダプタ。テストは `/app/test/` に `src` と同じ構成で置く
**Extension points**: 経路は `FeatureModule` を `app/src/server.ts` の `modules` に渡して追加する。`createApp` は認証ゲートを必須で受け取り、全ルートをログイン必須にする(公開パスは `auth/gate.ts` の許可リストだけ)。後続機能は `auth/index.ts` の `getCurrentUser(c)` でログイン中のユーザーを取得する。外部サービスは `ServiceDefinition`(`createLocal` / `createAws`)で登録し、`ServiceRegistry` が接続モードに応じて解決する
**Auth module**: `/app/src/auth/` に、プロバイダー(Cognito 版とローカル版を `ServiceDefinition` で切り替え)、ゲート、画面と `/auth/*` のルート、Cookie、Google ログインの state を置く。`/auth/` 配下は予約済み

### Infrastructure
**Location**: `/infra/`
**Purpose**: AWS CDK のスタック定義。環境名は `-c stage=dev|prod` で必須指定し、命名と削除ポリシーは `lib/stage.ts` に集約する
**Example**: `lib/foundation-stack.ts`(基盤)、`lib/auth-stack.ts`(認証。基盤の CloudFront のドメインを参照する一方向)、`lambda/pre-signup/`(Cognito のトリガー)。後続は通知スタックなど機能単位で追加する

### Container
**Location**: `/app/Dockerfile`(ビルドコンテキストはリポジトリ直下)、`/docker-compose.yml`、`/.dockerignore`
**Purpose**: ローカルと Lambda で同一イメージを使う。ローカル起動は `docker compose up --build`

### Scripts
**Location**: `/scripts/`
**Purpose**: 疎通確認(`docker-smoke.sh`、`deploy-smoke.sh`)

### Specs and Steering
**Location**: `.kiro/specs/`、`.kiro/steering/`
**Purpose**: 仕様と方針(cc-sdd)

## Naming Conventions

- **Files**: kebab-case
- **Types / Classes**: PascalCase
- **Functions / Variables**: camelCase
- **AWS リソース**: プロジェクト名をプレフィックスにする

## Import Organization

```typescript
import { createFeedService } from '../feed/service.js'  // 相対パス + .js 拡張子(NodeNext)
import { helper } from './helper.js'                  // 同一モジュール内も相対

// `@/` エイリアスは使わない(NodeNext のビルド後の JavaScript で実行時に解決できないため)
```

## Code Organization Principles

- 機能モジュール同士は公開インターフェース経由で依存し、内部実装に直接触れない
- 依存方向は auth → feed → notification / chatbot の順を守り、逆向きの依存を作らない
- 外部サービス(Cognito、SES、Bedrock、外部サイト)は薄いアダプタ層で包み、テストで差し替え可能にする
- 情報源の追加はアダプタの追加で行い、画面側の変更を最小にする

---
_Document patterns, not file trees. New files following patterns shouldn't require updates_
