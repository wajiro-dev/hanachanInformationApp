import { BACKOFF_MAX_MS } from '../policy.js';

/**
 * 次回試行時刻(ISO 8601)を返す純粋関数。
 * nextAttemptAt = now + baseIntervalMs × 2^consecutiveFailures(上限 BACKOFF_MAX_MS)。
 * consecutiveFailures は今回の失敗を数えた後の値を渡す。
 */
export function nextAttemptAt(
  now: Date,
  consecutiveFailures: number,
  baseIntervalMs: number,
): string {
  const failures = Math.max(0, Math.floor(consecutiveFailures));
  // 2^failures が上限を超えると分かった時点で打ち切り、巨大な指数を計算しない
  const maxFactor = Math.ceil(BACKOFF_MAX_MS / Math.max(1, baseIntervalMs));
  let factor = 1;
  for (let i = 0; i < failures && factor < maxFactor; i += 1) factor *= 2;
  const delayMs = Math.min(baseIntervalMs * factor, BACKOFF_MAX_MS);
  return new Date(now.getTime() + delayMs).toISOString();
}
