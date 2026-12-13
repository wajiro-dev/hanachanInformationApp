import type { Logger } from 'pino';
import {
  IN_RUN_MAX_ATTEMPTS,
  IN_RUN_RETRY_DELAYS_MS,
  LEASE_MS,
  MAX_TOTAL_ATTEMPTS,
} from '../policy.js';
import type { NotificationStore } from '../store.js';
import type { Delivery, NotificationEvent, Subscriber } from '../types.js';
import type { ComposedMail } from './mail.js';
import type { Mailer } from './mailer.js';

const NEXT_MORNING_MS = 24 * 60 * 60 * 1000;
const TERMINAL: ReadonlySet<Delivery['status']> = new Set(['sent', 'failed', 'gave_up']);

export interface DeliverDeps {
  readonly store: Pick<NotificationStore, 'claimDelivery' | 'finishDelivery'>;
  readonly mailer: Mailer;
  readonly compose: (event: NotificationEvent, subscriber: Subscriber) => Promise<ComposedMail>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => Date;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
}

export type DeliverOutcome = 'sent' | 'retry' | 'failed' | 'gave_up' | 'skipped' | 'abort';

export interface DeliverResult {
  readonly outcome: DeliverOutcome;
  /** SES へ送信を試みた回数(上限と間隔の管理用)。 */
  readonly sends: number;
}

/**
 * 1件のイベントを1人のユーザーへ送る。配信記録を確保してから送り、結果を記録する。
 * abort は SES の上限超過・アカウントの問題で、呼び出し側は以降の送信をやめる。
 */
export async function deliverToUser(
  deps: DeliverDeps,
  event: NotificationEvent,
  subscriber: Subscriber,
  existing: Delivery | undefined,
): Promise<DeliverResult> {
  const { store, mailer, logger } = deps;
  const log = { eventId: event.eventId, userId: subscriber.userId };
  if (existing !== undefined && TERMINAL.has(existing.status))
    return { outcome: 'skipped', sends: 0 };

  const mail = await deps.compose(event, subscriber);
  const claimedAt = deps.now();
  const claimed = await store.claimDelivery(
    event.eventId,
    subscriber.userId,
    claimedAt,
    new Date(claimedAt.getTime() + LEASE_MS),
  );
  if (!claimed) return { outcome: 'skipped', sends: 0 };

  let attempts = existing?.attempts ?? 0;
  let sends = 0;
  for (let run = 0; run < IN_RUN_MAX_ATTEMPTS; run += 1) {
    const result = await mailer.send({ to: subscriber.email, userId: subscriber.userId, mail });
    sends += 1;
    if (result.ok) {
      await store.finishDelivery(event.eventId, subscriber.userId, {
        status: 'sent',
        attempts: attempts + 1,
      });
      logger.info({ event: 'notification.delivery.sent', ...log }, 'notification sent');
      return { outcome: 'sent', sends };
    }
    if (result.kind === 'throttled' || result.kind === 'account') {
      await store.finishDelivery(event.eventId, subscriber.userId, { status: 'retry', attempts });
      logger.warn(
        { event: 'notification.delivery.retry', reason: result.kind, ...log },
        'sending limited; stopping this run',
      );
      return { outcome: 'abort', sends };
    }
    attempts += 1;
    if (result.kind === 'permanent') {
      await store.finishDelivery(event.eventId, subscriber.userId, { status: 'failed', attempts });
      logger.warn({ event: 'notification.delivery.failed', ...log }, 'permanent send failure');
      return { outcome: 'failed', sends };
    }
    const delay = IN_RUN_RETRY_DELAYS_MS[run];
    if (delay !== undefined && run < IN_RUN_MAX_ATTEMPTS - 1) await deps.sleep(delay);
  }

  if (event.source === 'schedule' || attempts >= MAX_TOTAL_ATTEMPTS) {
    await store.finishDelivery(event.eventId, subscriber.userId, { status: 'gave_up', attempts });
    logger.warn({ event: 'notification.delivery.gave_up', attempts, ...log }, 'gave up sending');
    return { outcome: 'gave_up', sends };
  }
  await store.finishDelivery(event.eventId, subscriber.userId, {
    status: 'retry',
    attempts,
    nextAttemptAt: new Date(deps.now().getTime() + NEXT_MORNING_MS),
  });
  logger.warn({ event: 'notification.delivery.retry', attempts, ...log }, 'will retry next run');
  return { outcome: 'retry', sends };
}
