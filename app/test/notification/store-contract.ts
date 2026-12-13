import { describe, expect, it } from 'vitest';
import type { NotificationStore } from '../../src/notification/store.js';
import type { NotificationEvent, Subscriber } from '../../src/notification/types.js';

export const T0 = new Date('2026-12-13T07:00:00.000Z');
export const later = (ms: number): Date => new Date(T0.getTime() + ms);

export const subscriber = (userId: string, overrides: Partial<Subscriber> = {}): Subscriber => ({
  userId,
  email: `${userId}@example.com`,
  enabled: true,
  enabledSince: T0.toISOString(),
  deliverability: 'ok',
  updatedAt: T0.toISOString(),
  ...overrides,
});

export const event = (
  eventId: string,
  overrides: Partial<NotificationEvent> = {},
): NotificationEvent => ({
  eventId,
  url: `https://example.com/${eventId}`,
  title: 'title',
  date: '2026-12-13',
  category: 'LIVE',
  source: 'news',
  firstSeenAt: T0.toISOString(),
  detectedAt: T0.toISOString(),
  state: 'pending',
  ...overrides,
});

/** メモリ実装と DynamoDB 実装が、同じ契約を満たすことを確認する。 */
export function describeStoreContract(name: string, create: () => NotificationStore): void {
  describe(`${name} (store contract)`, () => {
    it('creates a subscriber only when absent', async () => {
      const store = create();
      expect(await store.createIfAbsent(subscriber('u1'))).toBe(true);
      expect(await store.createIfAbsent(subscriber('u1', { email: 'other@example.com' }))).toBe(
        false,
      );
      expect((await store.get('u1'))?.email).toBe('u1@example.com');
      expect(await store.get('missing')).toBeUndefined();
    });

    it('updates enabledSince only when switching from OFF to ON', async () => {
      const store = create();
      await store.createIfAbsent(subscriber('u1'));
      const off = await store.setEnabled('u1', false, later(1000));
      expect(off).toMatchObject({ enabled: false, enabledSince: T0.toISOString() });
      const on = await store.setEnabled('u1', true, later(2000));
      expect(on).toMatchObject({ enabled: true, enabledSince: later(2000).toISOString() });
      const again = await store.setEnabled('u1', true, later(3000));
      expect(again).toMatchObject({ enabled: true, enabledSince: later(2000).toISOString() });
      expect(await store.setEnabled('missing', true, later(1))).toBeUndefined();
    });

    it('resets deliverability only when the email changes', async () => {
      const store = create();
      await store.createIfAbsent(subscriber('u1'));
      await store.setDeliverability('u1', 'blocked', later(1));
      await store.syncEmail('u1', 'u1@example.com', later(2));
      expect((await store.get('u1'))?.deliverability).toBe('blocked');
      await store.syncEmail('u1', 'new@example.com', later(3));
      expect(await store.get('u1')).toMatchObject({
        email: 'new@example.com',
        deliverability: 'ok',
      });
    });

    it('lists subscribers for the job', async () => {
      const store = create();
      await store.createIfAbsent(subscriber('u1'));
      await store.createIfAbsent(subscriber('u2'));
      expect((await store.list()).map((s) => s.userId).sort()).toEqual(['u1', 'u2']);
    });

    it('records the same event only once', async () => {
      const store = create();
      expect(await store.putEventIfAbsent(event('e1'))).toBe(true);
      expect(await store.putEventIfAbsent(event('e1'))).toBe(false);
      expect((await store.listPending()).map((e) => e.eventId)).toEqual(['e1']);
    });

    it('does not list baselined, done or expired events as pending', async () => {
      const store = create();
      await store.putEventIfAbsent(event('base', { state: 'baselined' }));
      await store.putEventIfAbsent(event('a'));
      await store.putEventIfAbsent(event('b'));
      await store.putEventIfAbsent(event('c'));
      await store.setEventState('a', 'done', later(1));
      await store.setEventState('b', 'expired', later(1));
      expect((await store.listPending()).map((e) => e.eventId)).toEqual(['c']);
      await store.setEventState('base', 'done', later(1));
      expect(await store.putEventIfAbsent(event('base'))).toBe(false);
    });

    it('tracks baselines per source', async () => {
      const store = create();
      expect(await store.isBaselined('news')).toBe(false);
      await store.putBaseline('news', T0);
      expect(await store.isBaselined('news')).toBe(true);
      expect(await store.isBaselined('schedule')).toBe(false);
    });

    it('lets only one claim succeed and respects the lease', async () => {
      const store = create();
      expect(await store.claimDelivery('e1', 'u1', T0, later(600_000))).toBe(true);
      expect(await store.claimDelivery('e1', 'u1', later(1000), later(601_000))).toBe(false);
      expect(await store.claimDelivery('e1', 'u1', later(600_000), later(1_200_000))).toBe(true);
    });

    it('does not re-claim sent, failed or gave_up deliveries', async () => {
      const store = create();
      for (const status of ['sent', 'failed', 'gave_up'] as const) {
        await store.claimDelivery('e1', status, T0, later(600_000));
        await store.finishDelivery('e1', status, { status, attempts: 1 });
        expect(await store.claimDelivery('e1', status, later(700_000), later(1_300_000))).toBe(
          false,
        );
      }
    });

    it('re-claims a retry delivery and keeps its attempts', async () => {
      const store = create();
      await store.claimDelivery('e1', 'u1', T0, later(600_000));
      await store.finishDelivery('e1', 'u1', {
        status: 'retry',
        attempts: 3,
        nextAttemptAt: later(86_400_000),
      });
      const [retry] = await store.listDeliveries('e1');
      expect(retry).toMatchObject({ status: 'retry', attempts: 3, leaseUntil: undefined });
      expect(await store.claimDelivery('e1', 'u1', later(1000), later(601_000))).toBe(true);
      const [sending] = await store.listDeliveries('e1');
      expect(sending).toMatchObject({ status: 'sending', attempts: 3 });
    });
  });
}
