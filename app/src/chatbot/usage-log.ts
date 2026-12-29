// 利用結果のログ。結果の種別・利用者の識別子・所要時間・トークン量・制限の枠だけを出す。
// 質問・回答・履歴・モデルのエラーメッセージは型に持たず、出力時にも固定のキーだけを取り出す(要件 3.3、6.4–6.6)。
import type { Logger } from 'pino';

export const USAGE_LOG_EVENT = 'chat.request.finished';

export type UsageOutcome =
  | 'success'
  | 'blocked'
  | 'timeout'
  | 'failed'
  | 'aborted'
  | 'limited'
  | 'unavailable'
  | 'disabled'
  | 'invalid';

export type LimitScope = 'hour' | 'day' | 'global';

export interface UsageLogEntry {
  readonly outcome: UsageOutcome;
  /** Cognito の不透明な識別子。 */
  readonly userId: string;
  readonly latencyMs: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** outcome が limited のときの制限の枠。 */
  readonly limitScope?: LimitScope;
}

/** 1リクエストにつき1件、info で出す。ログの失敗で応答を妨げない。 */
export function logUsage(logger: Pick<Logger, 'info'>, entry: UsageLogEntry): void {
  const record: Record<string, unknown> = {
    event: USAGE_LOG_EVENT,
    outcome: entry.outcome,
    userId: entry.userId,
    latencyMs: entry.latencyMs,
  };
  if (entry.inputTokens !== undefined) record.inputTokens = entry.inputTokens;
  if (entry.outputTokens !== undefined) record.outputTokens = entry.outputTokens;
  if (entry.limitScope !== undefined) record.limitScope = entry.limitScope;
  try {
    logger.info(record);
  } catch {
    // 記録できなくても、利用者への応答は続ける。例外の内容は記録しない。
  }
}
