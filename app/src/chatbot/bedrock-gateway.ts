// Bedrock ConverseStream の実装。ガードレール付きで呼び、停止理由と失敗を契約の型に写す。
import {
  BedrockRuntimeClient,
  ConverseStreamCommand,
  type ConverseStreamCommandOutput,
  type Message,
} from '@aws-sdk/client-bedrock-runtime';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { SsmLike } from '../services/secrets.js';
import {
  ModelError,
  type ModelChunk,
  type ModelErrorKind,
  type ModelGateway,
  type ModelInput,
  type ModelStopReason,
  type TokenUsage,
} from './model-gateway.js';
import type { ChatMessage, ChatRuntimeParams } from './types.js';

/** 回答の揺れを抑えるための控えめな温度。 */
const TEMPERATURE = 0.2;

/** テストで差し替える Bedrock クライアントの最小の形。 */
export interface BedrockLike {
  send(
    command: ConverseStreamCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<Pick<ConverseStreamCommandOutput, 'stream'>>;
}

const TIMEOUT_NAMES = new Set(['TimeoutError', 'RequestTimeoutException', 'ModelTimeoutException']);
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED']);
const UNAVAILABLE_NAMES = new Set([
  'ModelNotReadyException',
  'ServiceUnavailableException',
  'AccessDeniedException',
  'ResourceNotFoundException',
  'ServiceQuotaExceededException',
]);

/** 失敗の種別だけを取り出す。メッセージ本文(質問・回答を含みうる)は読まない。 */
export function classifyModelFailure(error: unknown): ModelErrorKind {
  if (error instanceof ModelError) return error.kind;
  if (typeof error !== 'object' || error === null) return 'failed';
  const name: unknown = Reflect.get(error, 'name');
  const code: unknown = Reflect.get(error, 'code');
  if (name === 'ThrottlingException') return 'throttled';
  if (typeof name === 'string' && TIMEOUT_NAMES.has(name)) return 'timeout';
  if (typeof code === 'string' && TIMEOUT_CODES.has(code)) return 'timeout';
  if (typeof name === 'string' && UNAVAILABLE_NAMES.has(name)) return 'unavailable';
  return 'failed';
}

function parseRuntimeParams(raw: string | undefined): ChatRuntimeParams | undefined {
  if (raw === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const { modelId, guardrailId, guardrailVersion } = parsed as Record<string, unknown>;
  if (
    typeof modelId !== 'string' ||
    modelId === '' ||
    typeof guardrailId !== 'string' ||
    guardrailId === '' ||
    typeof guardrailVersion !== 'string' ||
    guardrailVersion === ''
  ) {
    return undefined;
  }
  return { modelId, guardrailId, guardrailVersion };
}

function toBedrockMessages(messages: readonly ChatMessage[]): Message[] {
  return messages.map((message) =>
    message.role === 'user'
      ? {
          role: 'user',
          content: [
            { guardContent: { text: { text: message.text, qualifiers: ['guard_content'] } } },
          ],
        }
      : { role: 'assistant', content: [{ text: message.text }] },
  );
}

function mapStopReason(reason: string | undefined): ModelStopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'complete';
    case 'max_tokens':
      return 'max_tokens';
    case 'guardrail_intervened':
      return 'blocked';
    default:
      throw new ModelError('failed');
  }
}

export function createBedrockModelGateway(
  client: BedrockLike,
  ssm: SsmLike,
  prefix: string,
): ModelGateway {
  // 読めた値だけをキャッシュする(失敗は次の呼び出しで読み直す)。
  let cached: ChatRuntimeParams | undefined;

  async function loadParams(): Promise<ChatRuntimeParams> {
    if (cached !== undefined) return cached;
    let raw: string | undefined;
    try {
      const res = await ssm.send(
        new GetParameterCommand({ Name: `${prefix}chat/runtime`, WithDecryption: true }),
      );
      raw = res.Parameter?.Value;
    } catch {
      throw new ModelError('unavailable');
    }
    const params = parseRuntimeParams(raw);
    if (params === undefined) throw new ModelError('unavailable');
    cached = params;
    return params;
  }

  async function* stream(input: ModelInput, signal: AbortSignal): AsyncGenerator<ModelChunk> {
    const params = await loadParams();
    if (signal.aborted) return;
    try {
      const response = await client.send(
        new ConverseStreamCommand({
          modelId: params.modelId,
          system: [{ text: input.system }],
          messages: toBedrockMessages(input.messages),
          inferenceConfig: { maxTokens: input.maxOutputTokens, temperature: TEMPERATURE },
          guardrailConfig: {
            guardrailIdentifier: params.guardrailId,
            guardrailVersion: params.guardrailVersion,
            streamProcessingMode: 'sync',
          },
        }),
        { abortSignal: signal },
      );
      if (response.stream === undefined) throw new ModelError('failed');

      // ガードレールの介入メッセージは停止理由の直前の断片として届くため、
      // 1断片だけ保留し、介入で終わったときは捨てる。
      let held: string | undefined;
      let stop: ModelStopReason | undefined;
      let usage: TokenUsage | undefined;
      for await (const event of response.stream) {
        if (signal.aborted) return;
        const text = event.contentBlockDelta?.delta?.text;
        if (text !== undefined && text !== '') {
          if (held !== undefined) yield { kind: 'text', text: held };
          held = text;
        } else if (event.messageStop !== undefined) {
          stop = mapStopReason(event.messageStop.stopReason);
        } else if (event.metadata?.usage !== undefined) {
          const { inputTokens, outputTokens } = event.metadata.usage;
          if (inputTokens !== undefined && outputTokens !== undefined) {
            usage = { inputTokens, outputTokens };
          }
        }
      }
      if (signal.aborted) return;
      if (stop === undefined) throw new ModelError('failed');
      if (held !== undefined && stop !== 'blocked') yield { kind: 'text', text: held };
      yield { kind: 'end', stop, usage };
    } catch (error) {
      if (signal.aborted) return;
      const kind = classifyModelFailure(error);
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'chat.model.failure',
          kind,
          errorName: error instanceof Error ? error.name : typeof error,
          ...(error instanceof Error && error.name === 'AccessDeniedException'
            ? { denied: error.message.slice(0, 500) }
            : {}),
        }),
      );
      throw new ModelError(kind);
    }
  }

  return { stream };
}

export function createAwsBedrockModelGateway(region: string, prefix: string): ModelGateway {
  return createBedrockModelGateway(
    new BedrockRuntimeClient({ region }) as unknown as BedrockLike,
    new SSMClient({ region }),
    prefix,
  );
}
