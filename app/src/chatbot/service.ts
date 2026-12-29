import type { Logger } from 'pino';
import type { FeedReader } from '../feed/index.js';
import { buildGrounding } from './grounding.js';
import type { Grounding } from './grounding.js';
import type { UsageLimiter } from './limiter.js';
import type { ModelChunk, ModelGateway, TokenUsage } from './model-gateway.js';
import { ModelError } from './model-gateway.js';
import { buildPrompt } from './prompt.js';
import { extractSources } from './sources.js';
import { validateChatRequest } from './request-guard.js';
import type { ChatSettingsProvider } from './settings.js';
import { ANSWER_DEADLINE_MS } from './types.js';
import type {
  ChatLimits,
  ChatRejection,
  ChatRequest,
  ChatStreamEvent,
  FailureKind,
  RejectionKind,
} from './types.js';
import { logUsage } from './usage-log.js';
import type { LimitScope, UsageOutcome } from './usage-log.js';

export interface ChatServiceDeps {
  readonly settings: ChatSettingsProvider;
  readonly limiter: UsageLimiter;
  readonly feed: FeedReader;
  /** 応答の生成段階で使う。受付前の判定では呼ばない。 */
  readonly gateway: ModelGateway;
  readonly logger: Pick<Logger, 'info'>;
  readonly now: () => Date;
  /** 回答の期限(ミリ秒)。省略時は ANSWER_DEADLINE_MS。テストで短くするために注入できる。 */
  readonly deadlineMs?: number;
  /** 期限のタイマー。解除関数を返す。省略時は setTimeout。 */
  readonly setTimer?: (callback: () => void, ms: number) => () => void;
}

export interface PreflightInput {
  readonly userId: string;
  readonly body: unknown;
}

/** モデルを呼ぶ前の拒否。状態コードは設計の写像(入力不正 400、上限 429、無効・利用不可 503)。 */
export interface PreflightRejected {
  readonly kind: 'rejected';
  readonly status: 400 | 429 | 503;
  readonly rejection: ChatRejection;
}

/** 受付に成功した文脈。応答の生成段階はこれだけを入力にする。 */
export interface PreflightAdmitted {
  readonly kind: 'admitted';
  readonly userId: string;
  readonly request: ChatRequest;
  readonly limits: ChatLimits;
  readonly grounding: Grounding;
  readonly startedAt: Date;
}

export type PreflightResult = PreflightRejected | PreflightAdmitted;

const UNAVAILABLE_MESSAGE = '現在AIチャットを利用できません。しばらくしてからお試しください。';

export function statusFor(kind: RejectionKind): 400 | 429 | 503 {
  switch (kind) {
    case 'invalid_input':
    case 'too_long':
      return 400;
    case 'user_limited':
    case 'global_limited':
      return 429;
    default:
      return 503;
  }
}

function outcomeFor(kind: RejectionKind): UsageOutcome {
  switch (kind) {
    case 'invalid_input':
    case 'too_long':
    case 'forbidden':
      return 'invalid';
    case 'user_limited':
    case 'global_limited':
      return 'limited';
    case 'disabled':
      return 'disabled';
    default:
      return 'unavailable';
  }
}

/**
 * 設定→入力検証→根拠→利用制限の受付の順に判定する。拒否したときはモデルを呼ばず、
 * 利用ログを1件残して拒否の結果を返す。会話内容は保存せずログにも渡さない。
 */
export async function preflight(
  deps: ChatServiceDeps,
  input: PreflightInput,
): Promise<PreflightResult> {
  const startedAt = deps.now();

  const rejected = (
    kind: RejectionKind,
    message: string,
    extra: { retryAfterSeconds?: number; limitScope?: LimitScope } = {},
  ): PreflightRejected => {
    logUsage(deps.logger, {
      outcome: outcomeFor(kind),
      userId: input.userId,
      latencyMs: Math.max(0, deps.now().getTime() - startedAt.getTime()),
      ...(extra.limitScope === undefined ? {} : { limitScope: extra.limitScope }),
    });
    return {
      kind: 'rejected',
      status: statusFor(kind),
      rejection: {
        ok: false,
        error: {
          kind,
          message,
          ...(extra.retryAfterSeconds === undefined
            ? {}
            : { retryAfterSeconds: extra.retryAfterSeconds }),
        },
      },
    };
  };

  let settings;
  try {
    settings = await deps.settings.read();
  } catch {
    return rejected('unavailable', UNAVAILABLE_MESSAGE);
  }
  if (!settings.enabled) {
    return rejected('disabled', '現在AIチャットは利用できません。');
  }

  const validation = validateChatRequest(input.body, settings.limits);
  if (!validation.ok) {
    return rejected(validation.error.kind, validation.error.message);
  }

  let grounding: Grounding | undefined;
  try {
    grounding = buildGrounding(await deps.feed.readSnapshot(startedAt), startedAt);
  } catch {
    return rejected('unavailable', UNAVAILABLE_MESSAGE);
  }
  if (grounding === undefined) {
    return rejected('unavailable', UNAVAILABLE_MESSAGE);
  }

  let admit;
  try {
    admit = await deps.limiter.admit(input.userId, startedAt, settings.limits);
  } catch {
    return rejected('unavailable', UNAVAILABLE_MESSAGE);
  }
  if (admit.kind === 'user_limited') {
    return rejected(
      'user_limited',
      admit.scope === 'hour'
        ? '1時間あたりの利用上限に達しました。時間をおいてお試しください。'
        : '本日の利用上限に達しました。明日以降にお試しください。',
      { retryAfterSeconds: admit.retryAfterSeconds, limitScope: admit.scope },
    );
  }
  if (admit.kind === 'global_limited') {
    return rejected(
      'global_limited',
      '本日はご利用が集中しているため、受付を終了しました。明日以降にお試しください。',
      { retryAfterSeconds: admit.retryAfterSeconds, limitScope: 'global' },
    );
  }

  return {
    kind: 'admitted',
    userId: input.userId,
    request: validation.request,
    limits: settings.limits,
    grounding,
    startedAt,
  };
}

export type ChatOutcome =
  | {
      readonly kind: 'rejected';
      readonly status: 400 | 429 | 503;
      readonly rejection: ChatRejection;
    }
  | { readonly kind: 'stream'; readonly events: AsyncIterable<ChatStreamEvent> };

export interface ChatService {
  handle(input: {
    readonly userId: string;
    readonly body: unknown;
    readonly signal: AbortSignal;
  }): Promise<ChatOutcome>;
}

const FAILURE_MESSAGE: Readonly<Record<FailureKind, string>> = {
  blocked: 'この内容にはお答えできません。',
  timeout: '回答の生成に時間がかかりすぎました。もう一度お試しください。',
  failed: '回答を生成できませんでした。しばらくしてからお試しください。',
};

const defaultSetTimer = (callback: () => void, ms: number): (() => void) => {
  const handle = setTimeout(callback, ms);
  return () => clearTimeout(handle);
};

type Interrupt = 'deadline' | 'aborted';

/**
 * 受付後の生成。期限と呼び出し元の切断は、モデルが信号を無視して止まっても待たないよう、
 * 次の断片の待機と競わせて検知する。`end` を返さずに止まったときは、期限なら timeout、
 * 切断なら何も返さず(aborted としてログのみ)、それ以外は failed として扱う。
 * 回答全文はこの関数内の変数にだけ持ち、出典の抽出後に捨てる。
 */
async function* generate(
  deps: ChatServiceDeps,
  ctx: PreflightAdmitted,
  callerSignal: AbortSignal,
): AsyncGenerator<ChatStreamEvent, void, void> {
  const controller = new AbortController();
  let logged = false;
  const finish = (
    outcome: 'success' | 'blocked' | 'timeout' | 'failed' | 'aborted',
    usage?: TokenUsage,
  ): void => {
    if (logged) return;
    logged = true;
    logUsage(deps.logger, {
      outcome,
      userId: ctx.userId,
      latencyMs: Math.max(0, deps.now().getTime() - ctx.startedAt.getTime()),
      ...(usage === undefined
        ? {}
        : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }),
    });
  };

  let resolveInterrupt: (value: Interrupt) => void = () => {};
  const interrupt = new Promise<Interrupt>((resolve) => {
    resolveInterrupt = resolve;
  });
  const onAbort = (): void => {
    controller.abort();
    resolveInterrupt('aborted');
  };
  const cancelTimer = (deps.setTimer ?? defaultSetTimer)(() => {
    controller.abort();
    resolveInterrupt('deadline');
  }, deps.deadlineMs ?? ANSWER_DEADLINE_MS);
  if (callerSignal.aborted) onAbort();
  else callerSignal.addEventListener('abort', onAbort, { once: true });

  const failure = (kind: FailureKind): ChatStreamEvent => ({
    type: 'error',
    kind,
    message: FAILURE_MESSAGE[kind],
  });

  let iterator: AsyncIterator<ModelChunk> | undefined;
  try {
    let answer = '';
    let end: Extract<ModelChunk, { kind: 'end' }> | undefined;
    let interrupted: Interrupt | undefined;
    try {
      if (callerSignal.aborted) {
        interrupted = 'aborted';
      } else {
        const prompt = buildPrompt({
          grounding: ctx.grounding,
          history: ctx.request.history,
          question: ctx.request.question,
          now: ctx.startedAt,
          maxOutputTokens: ctx.limits.maxOutputTokens,
        });
        iterator = deps.gateway.stream(prompt, controller.signal)[Symbol.asyncIterator]();
        while (end === undefined && interrupted === undefined) {
          const pending = iterator.next();
          pending.catch(() => {});
          const result = await Promise.race([pending, interrupt]);
          if (result === 'deadline' || result === 'aborted') {
            interrupted = result;
            break;
          }
          if (result.done === true) break;
          const chunk = result.value;
          if (chunk.kind === 'end') {
            end = chunk;
          } else if (chunk.text.length > 0) {
            answer += chunk.text;
            yield { type: 'delta', text: chunk.text };
          }
        }
      }
    } catch (error) {
      const kind: FailureKind =
        error instanceof ModelError && error.kind === 'timeout' ? 'timeout' : 'failed';
      finish(kind);
      yield failure(kind);
      return;
    }

    if (interrupted === 'aborted') {
      finish('aborted');
      return;
    }
    if (interrupted === 'deadline') {
      finish('timeout');
      yield failure('timeout');
      return;
    }
    if (end === undefined) {
      // end を返さずに止まった(中止でも期限でもない)ときは、完了と扱わず失敗にする。
      finish('failed');
      yield failure('failed');
      return;
    }
    if (end.stop === 'blocked') {
      finish('blocked', end.usage);
      yield failure('blocked');
      return;
    }
    const sources = extractSources(answer, ctx.grounding);
    answer = '';
    finish('success', end.usage);
    yield { type: 'done', sources, dataAsOf: ctx.grounding.dataAsOf };
  } finally {
    cancelTimer();
    callerSignal.removeEventListener('abort', onAbort);
    controller.abort();
    // 呼び出し側が途中で読み取りをやめた場合も、ログは1件だけ残す。
    finish('aborted');
    void iterator?.return?.()?.catch?.(() => {});
  }
}

export function createChatService(deps: ChatServiceDeps): ChatService {
  return {
    async handle({ userId, body, signal }) {
      const result = await preflight(deps, { userId, body });
      if (result.kind === 'rejected') return result;
      return { kind: 'stream', events: generate(deps, result, signal) };
    },
  };
}
