import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { dayWindow, hourWindow, type AdmitResult, type UsageLimiter } from './limiter.js';

const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * HOUR_SECONDS;
const CONDITIONAL_CHECK_FAILED = 'ConditionalCheckFailed';

/** 実際の DynamoDBDocumentClient が満たす、使う分だけの最小の形。 */
export interface DynamoSender {
  send(command: TransactWriteCommand): Promise<unknown>;
}

interface CancellationReason {
  readonly Code?: string;
}

function cancellationReasons(error: unknown): readonly CancellationReason[] | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const e = error as { name?: unknown; CancellationReasons?: unknown };
  if (e.name !== 'TransactionCanceledException') return undefined;
  return Array.isArray(e.CancellationReasons)
    ? (e.CancellationReasons as CancellationReason[])
    : undefined;
}

const digits = (id: string): string => id.replace(/\D/g, '');

/**
 * DynamoDB を使う UsageLimiter。
 * 3つのカウンターを、条件付きの加算を含む1つの TransactWriteItems で原子的に消費する。
 * 上限超過(ConditionalCheckFailed)以外の失敗は例外として伝える。
 */
export function createDynamoUsageLimiter(client: DynamoSender, tableName: string): UsageLimiter {
  return {
    async admit(userId, now, limits): Promise<AdmitResult> {
      const hour = hourWindow(now);
      const day = dayWindow(now);
      const nowSeconds = Math.floor(now.getTime() / 1000);
      const counters = [
        {
          pk: `USER#${userId}`,
          sk: `H#${digits(hour.id)}`,
          limit: limits.perUserPerHour,
          expiresAt: nowSeconds + hour.retryAfterSeconds + 2 * HOUR_SECONDS,
        },
        {
          pk: `USER#${userId}`,
          sk: `D#${digits(day.id)}`,
          limit: limits.perUserPerDay,
          expiresAt: nowSeconds + day.retryAfterSeconds + 2 * DAY_SECONDS,
        },
        {
          pk: 'GLOBAL',
          sk: `D#${digits(day.id)}`,
          limit: limits.globalPerDay,
          expiresAt: nowSeconds + day.retryAfterSeconds + 2 * DAY_SECONDS,
        },
      ];

      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: counters.map((c) => ({
              Update: {
                TableName: tableName,
                Key: { pk: c.pk, sk: c.sk },
                UpdateExpression: 'SET #count = if_not_exists(#count, :zero) + :one, #exp = :exp',
                ConditionExpression:
                  '(attribute_not_exists(#count) AND :limit > :zero) OR #count < :limit',
                ExpressionAttributeNames: { '#count': 'count', '#exp': 'expiresAt' },
                ExpressionAttributeValues: {
                  ':zero': 0,
                  ':one': 1,
                  ':limit': c.limit,
                  ':exp': c.expiresAt,
                },
              },
            })),
          }),
        );
        return { kind: 'admitted' };
      } catch (error) {
        const reasons = cancellationReasons(error);
        if (reasons === undefined) throw error;
        const failed = counters.map((_, i) => reasons[i]?.Code === CONDITIONAL_CHECK_FAILED);
        // 競合・スロットリングなど上限超過以外の理由が混ざっていれば例外にする
        const onlyLimits = counters.every(
          (_, i) => reasons[i]?.Code === CONDITIONAL_CHECK_FAILED || reasons[i]?.Code === 'None',
        );
        if (!onlyLimits) throw error;
        if (failed[0]) {
          return { kind: 'user_limited', scope: 'hour', retryAfterSeconds: hour.retryAfterSeconds };
        }
        if (failed[1]) {
          return { kind: 'user_limited', scope: 'day', retryAfterSeconds: day.retryAfterSeconds };
        }
        if (failed[2]) {
          return { kind: 'global_limited', retryAfterSeconds: day.retryAfterSeconds };
        }
        throw error;
      }
    },
  };
}
