# Project Structure

コードはまだ存在しない。以下は初期方針で、platform-foundation の実装で具体化したら更新する。

## Organization Philosophy

機能(仕様)単位でモジュールを分ける feature-first 構成。1つのリポジトリにアプリとインフラ(CDK)を置く。仕様の境界(基盤、認証、情報一覧、通知、チャット)を、コードのモジュール境界に揃える。

## Directory Patterns

### Application
**Location**: `/app/`
**Purpose**: Web アプリ本体。機能ごとのモジュール(`auth`、`feed`、`notification`、`chatbot`)と共通基盤
**Example**: `/app/src/feed/` に情報一覧のルート、サービス、情報源アダプタ

### Infrastructure
**Location**: `/infra/`
**Purpose**: AWS CDK のスタック定義。機能単位でスタックを分ける
**Example**: 認証スタック、アプリスタック、通知スタック

### Container
**Location**: リポジトリ直下または `/app/`
**Purpose**: Dockerfile と docker compose。ローカルと Lambda で同一イメージを使う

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
import { feedService } from '@/feed/service'  // 絶対パス(@/ は app/src)
import { helper } from './helper'              // 同一モジュール内は相対
```

## Code Organization Principles

- 機能モジュール同士は公開インターフェース経由で依存し、内部実装に直接触れない
- 依存方向は auth → feed → notification / chatbot の順を守り、逆向きの依存を作らない
- 外部サービス(Cognito、SES、Bedrock、外部サイト)は薄いアダプタ層で包み、テストで差し替え可能にする
- 情報源の追加はアダプタの追加で行い、画面側の変更を最小にする

---
_Document patterns, not file trees. New files following patterns shouldn't require updates_
