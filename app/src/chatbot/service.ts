import type { Logger } from 'pino';
import type { FeedReader } from '../feed/index.js';
import { buildGrounding } from './grounding.js';
import type { Grounding } from './grounding.js';
import type { UsageLimiter } from './limiter.js';
import type { ModelGateway } from './model-gateway.js';
import { validateChatRequest } from './request-guard.js';
import type { ChatSettingsProvider } from './settings.js';
import type { ChatLimits, ChatRejection, ChatRequest, RejectionKind } from './types.js';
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
