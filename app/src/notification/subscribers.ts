import type { CurrentUser } from '../http/feature-module.js';
import type { SubscriberStore } from './store.js';
import type { Subscriber } from './types.js';

const CONFIRMED_CACHE_MS = 5 * 60 * 1000;

export interface SubscribersService {
  /** 登録がなければ ON で作り created=true を返す。あればメールアドレスを同期する。 */
  ensureSubscriber(
    user: CurrentUser,
    now: Date,
  ): Promise<{ readonly subscriber: Subscriber; readonly created: boolean }>;
  get(userId: string): Promise<Subscriber | undefined>;
  setEnabled(userId: string, enabled: boolean, now: Date): Promise<Subscriber | undefined>;
  applyBlock(userId: string, now: Date): Promise<void>;
}

export function createSubscribersService(store: SubscriberStore): SubscribersService {
  const confirmed = new Map<string, { subscriber: Subscriber; at: number }>();

  return {
    async ensureSubscriber(user, now) {
      const cached = confirmed.get(user.id);
      if (
        cached !== undefined &&
        now.getTime() - cached.at < CONFIRMED_CACHE_MS &&
        cached.subscriber.email === user.email
      )
        return { subscriber: cached.subscriber, created: false };

      const iso = now.toISOString();
      const fresh: Subscriber = {
        userId: user.id,
        email: user.email,
        enabled: true,
        enabledSince: iso,
        deliverability: 'ok',
        updatedAt: iso,
      };
      let subscriber = fresh;
      const created = await store.createIfAbsent(fresh);
      if (!created) {
        const existing = await store.get(user.id);
        if (existing === undefined) throw new Error('Subscriber disappeared after creation check');
        if (existing.email !== user.email) {
          await store.syncEmail(user.id, user.email, now);
          subscriber = { ...existing, email: user.email, deliverability: 'ok', updatedAt: iso };
        } else subscriber = existing;
      }
      confirmed.set(user.id, { subscriber, at: now.getTime() });
      return { subscriber, created };
    },
    get: (userId) => store.get(userId),
    async setEnabled(userId, enabled, now) {
      confirmed.delete(userId);
      return store.setEnabled(userId, enabled, now);
    },
    async applyBlock(userId, now) {
      confirmed.delete(userId);
      await store.setDeliverability(userId, 'blocked', now);
    },
  };
}
