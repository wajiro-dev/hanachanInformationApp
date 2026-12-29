import type { ServiceDefinition } from '../services/registry.js';
import { createDynamoDocumentClient } from '../feed/dynamo-store.js';
import { createDynamoUsageLimiter } from './dynamo-limiter.js';
import { createMemoryUsageLimiter } from './memory-limiter.js';
import type { ChatLimits } from './types.js';

export type AdmitResult =
  | { readonly kind: 'admitted' }
  | {
      readonly kind: 'user_limited';
      readonly scope: 'hour' | 'day';
      readonly retryAfterSeconds: number;
    }
  | { readonly kind: 'global_limited'; readonly retryAfterSeconds: number };

export interface UsageLimiter {
  /**
   * ユーザー(時間・日)と全体(日)の3つのカウンターを1回でまとめて消費する。
   * どれかが上限に達していれば何も消費せず拒否する(ユーザーの時間→日→全体の順に報告)。
   * 基盤の障害は例外を投げる。
   */
  admit(userId: string, now: Date, limits: ChatLimits): Promise<AdmitResult>;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** UTC の時刻の枠の識別子(例: `2026-06-10T03`)と、次の区切りまでの秒数。 */
export function hourWindow(now: Date): { readonly id: string; readonly retryAfterSeconds: number } {
  const t = now.getTime();
  const start = Math.floor(t / HOUR_MS) * HOUR_MS;
  return {
    id: new Date(start).toISOString().slice(0, 13),
    retryAfterSeconds: Math.max(1, Math.ceil((start + HOUR_MS - t) / 1000)),
  };
}

/** 日本時間の日付の枠の識別子(例: `2026-06-10`)と、次の日本時間 0 時までの秒数。 */
export function dayWindow(now: Date): { readonly id: string; readonly retryAfterSeconds: number } {
  const jst = now.getTime() + JST_OFFSET_MS;
  const start = Math.floor(jst / DAY_MS) * DAY_MS;
  return {
    id: new Date(start).toISOString().slice(0, 10),
    retryAfterSeconds: Math.max(1, Math.ceil((start + DAY_MS - jst) / 1000)),
  };
}

export const usageLimiterDefinition: ServiceDefinition<UsageLimiter> = {
  name: 'usage-limiter',
  createLocal: () => createMemoryUsageLimiter(),
  createAws: (_context, aws) =>
    createDynamoUsageLimiter(createDynamoDocumentClient(aws.region), aws.chatTableName),
};
