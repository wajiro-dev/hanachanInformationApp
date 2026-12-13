import type { NotificationEvent, Subscriber } from '../types.js';

/** 通知が ON、配信可否が正常、ON にした時刻が検知時刻以前のユーザーだけを返す。 */
export function selectRecipients(
  event: NotificationEvent,
  subscribers: readonly Subscriber[],
): readonly Subscriber[] {
  return subscribers.filter(
    (subscriber) =>
      subscriber.enabled &&
      subscriber.deliverability === 'ok' &&
      subscriber.enabledSince <= event.detectedAt,
  );
}
