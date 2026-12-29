// モデル呼び出しの契約(型・失敗の種別・サービス登録)。実装は local-gateway.ts / bedrock-gateway.ts。
import type { ServiceDefinition } from '../services/registry.js';
import { createAwsBedrockModelGateway } from './bedrock-gateway.js';
import { createLocalModelGateway } from './local-gateway.js';
import type { ChatMessage } from './types.js';

/**
 * モデル入力。messages の role が 'user' の発言が、ゲートウェイでガードレールの
 * 評価対象(guardContent)として包まれる。最後は必ずユーザー発言。
 */
export interface ModelInput {
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly maxOutputTokens: number;
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export type ModelStopReason = 'complete' | 'max_tokens' | 'blocked';

export type ModelChunk =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'end';
      readonly stop: ModelStopReason;
      readonly usage: TokenUsage | undefined;
    };

export type ModelErrorKind = 'throttled' | 'timeout' | 'unavailable' | 'failed';

/** モデル呼び出しの失敗。メッセージには種別だけを入れ、質問・回答を含めない。 */
export class ModelError extends Error {
  constructor(readonly kind: ModelErrorKind) {
    super(kind);
    this.name = 'ModelError';
  }
}

export interface ModelGateway {
  /**
   * 断片を逐次返し、末尾に `end` を1回だけ返す。`blocked` の後に `text` は出ない。
   * 失敗は ModelError を投げる。中止信号を受けたら、`end` を返さずに止まる。
   * 呼び出しごとに外部状態を保持しない。
   */
  stream(input: ModelInput, signal: AbortSignal): AsyncIterable<ModelChunk>;
}

export const modelGatewayDefinition: ServiceDefinition<ModelGateway> = {
  name: 'model-gateway',
  createLocal: () => createLocalModelGateway(),
  createAws: (_context, aws) => createAwsBedrockModelGateway(aws.region, aws.secretsPrefix),
};
