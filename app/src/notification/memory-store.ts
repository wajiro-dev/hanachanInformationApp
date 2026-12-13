import type { DeliveryResult, NotificationStore } from './store.js';
import type { Delivery, NotificationEvent, NotificationSource, Subscriber } from './types.js';

export function createMemoryNotificationStore(): NotificationStore {
  const subscribers = new Map<string, Subscriber>();
  const events = new Map<string, NotificationEvent>();
  const deliveries = new Map<string, Delivery>();
  const baselines = new Map<NotificationSource, Date>();
  const deliveryKey = (eventId: string, userId: string): string => `${eventId}|${userId}`;

  return {
    get: (userId) => Promise.resolve(subscribers.get(userId)),
    createIfAbsent(subscriber) {
      if (subscribers.has(subscriber.userId)) return Promise.resolve(false);
      subscribers.set(subscriber.userId, subscriber);
      return Promise.resolve(true);
    },
    setEnabled(userId, enabled, now) {
      const current = subscribers.get(userId);
      if (current === undefined) return Promise.resolve(undefined);
      const iso = now.toISOString();
      const next: Subscriber = {
        ...current,
        enabled,
        enabledSince: enabled && !current.enabled ? iso : current.enabledSince,
        updatedAt: iso,
      };
      subscribers.set(userId, next);
      return Promise.resolve(next);
    },
    syncEmail(userId, email, now) {
      const current = subscribers.get(userId);
      if (current !== undefined && current.email !== email) {
        subscribers.set(userId, {
          ...current,
          email,
          deliverability: 'ok',
          updatedAt: now.toISOString(),
        });
      }
      return Promise.resolve();
    },
    setDeliverability(userId, state, now) {
      const current = subscribers.get(userId);
      if (current !== undefined) {
        subscribers.set(userId, {
          ...current,
          deliverability: state,
          updatedAt: now.toISOString(),
        });
      }
      return Promise.resolve();
    },
    list: () => Promise.resolve([...subscribers.values()]),
    putEventIfAbsent(event) {
      if (events.has(event.eventId)) return Promise.resolve(false);
      events.set(event.eventId, event);
      return Promise.resolve(true);
    },
    isBaselined: (source) => Promise.resolve(baselines.has(source)),
    putBaseline(source, at) {
      baselines.set(source, at);
      return Promise.resolve();
    },
    listPending: () =>
      Promise.resolve(
        [...events.values()]
          .filter((event) => event.state === 'pending')
          .sort((a, b) => a.detectedAt.localeCompare(b.detectedAt)),
      ),
    setEventState(eventId, state) {
      const current = events.get(eventId);
      if (current?.state === 'pending') events.set(eventId, { ...current, state });
      return Promise.resolve();
    },
    listDeliveries: (eventId) =>
      Promise.resolve([...deliveries.values()].filter((delivery) => delivery.eventId === eventId)),
    claimDelivery(eventId, userId, now, lease) {
      const key = deliveryKey(eventId, userId);
      const current = deliveries.get(key);
      const claimable =
        current === undefined ||
        current.status === 'retry' ||
        (current.status === 'sending' &&
          current.leaseUntil !== undefined &&
          current.leaseUntil <= now.toISOString());
      if (!claimable) return Promise.resolve(false);
      deliveries.set(key, {
        eventId,
        userId,
        status: 'sending',
        attempts: current?.attempts ?? 0,
        nextAttemptAt: current?.nextAttemptAt,
        leaseUntil: lease.toISOString(),
      });
      return Promise.resolve(true);
    },
    finishDelivery(eventId, userId, result: DeliveryResult) {
      const key = deliveryKey(eventId, userId);
      const current = deliveries.get(key);
      if (current?.status === 'sending') {
        deliveries.set(key, {
          ...current,
          status: result.status,
          attempts: result.attempts,
          nextAttemptAt: result.nextAttemptAt?.toISOString(),
          leaseUntil: undefined,
        });
      }
      return Promise.resolve();
    },
  };
}
