import { dayWindow, hourWindow, type AdmitResult, type UsageLimiter } from './limiter.js';

/**
 * ローカル・テスト用の UsageLimiter。
 * 判定と加算を await なしの同期処理で行うため、同時呼び出しでも上限を超えない。
 */
export function createMemoryUsageLimiter(): UsageLimiter {
  const counters = new Map<string, number>();

  function prune(hourId: string, dayId: string): void {
    for (const key of counters.keys()) {
      const stale =
        (key.startsWith('uh#') && !key.endsWith(`#${hourId}`)) ||
        ((key.startsWith('ud#') || key.startsWith('gd#')) && !key.endsWith(`#${dayId}`));
      if (stale) counters.delete(key);
    }
  }

  return {
    async admit(userId, now, limits): Promise<AdmitResult> {
      const hour = hourWindow(now);
      const day = dayWindow(now);
      prune(hour.id, day.id);
      const userHourKey = `uh#${userId}#${hour.id}`;
      const userDayKey = `ud#${userId}#${day.id}`;
      const globalDayKey = `gd#${day.id}`;

      if ((counters.get(userHourKey) ?? 0) >= limits.perUserPerHour) {
        return { kind: 'user_limited', scope: 'hour', retryAfterSeconds: hour.retryAfterSeconds };
      }
      if ((counters.get(userDayKey) ?? 0) >= limits.perUserPerDay) {
        return { kind: 'user_limited', scope: 'day', retryAfterSeconds: day.retryAfterSeconds };
      }
      if ((counters.get(globalDayKey) ?? 0) >= limits.globalPerDay) {
        return { kind: 'global_limited', retryAfterSeconds: day.retryAfterSeconds };
      }
      for (const key of [userHourKey, userDayKey, globalDayKey]) {
        counters.set(key, (counters.get(key) ?? 0) + 1);
      }
      return { kind: 'admitted' };
    },
  };
}
