import { describe, expect, it, vi } from 'vitest';
import { createMemoryNotificationStore } from '../../src/notification/memory-store.js';
import { createSubscribersService } from '../../src/notification/subscribers.js';

const user = { id: 'u1', email: 'u1@example.com' };
const T0 = new Date('2026-12-13T00:00:00.000Z');
const after = (ms: number) => new Date(T0.getTime() + ms);

describe('subscribers service', () => {
  it('registers as ON on first access and reports created once', async () => {
    const service = createSubscribersService(createMemoryNotificationStore());
    const first = await service.ensureSubscriber(user, T0);
    expect(first.created).toBe(true);
    expect(first.subscriber).toMatchObject({
      enabled: true,
      enabledSince: T0.toISOString(),
      email: 'u1@example.com',
    });
    expect((await service.ensureSubscriber(user, after(1000))).created).toBe(false);
  });

  it('updates enabledSince on OFF to ON but not on repeated ON', async () => {
    const service = createSubscribersService(createMemoryNotificationStore());
    await service.ensureSubscriber(user, T0);
    expect((await service.setEnabled('u1', false, after(1000)))?.enabled).toBe(false);
    expect((await service.get('u1'))?.enabled).toBe(false);
    const on = await service.setEnabled('u1', true, after(2000));
    expect(on?.enabledSince).toBe(after(2000).toISOString());
    const again = await service.setEnabled('u1', true, after(3000));
    expect(again?.enabledSince).toBe(after(2000).toISOString());
  });

  it('syncs a changed email and restores deliverability', async () => {
    const service = createSubscribersService(createMemoryNotificationStore());
    await service.ensureSubscriber(user, T0);
    await service.applyBlock('u1', after(1000));
    expect((await service.get('u1'))?.deliverability).toBe('blocked');
    await service.ensureSubscriber({ id: 'u1', email: 'new@example.com' }, after(2000));
    expect(await service.get('u1')).toMatchObject({
      email: 'new@example.com',
      deliverability: 'ok',
    });
  });

  it('caches confirmed users to avoid repeated store reads', async () => {
    const store = createMemoryNotificationStore();
    const create = vi.spyOn(store, 'createIfAbsent');
    const service = createSubscribersService(store);
    await service.ensureSubscriber(user, T0);
    await service.ensureSubscriber(user, after(60_000));
    expect(create).toHaveBeenCalledTimes(1);
    await service.ensureSubscriber(user, after(6 * 60_000));
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('stores only the login email of the given user', async () => {
    const store = createMemoryNotificationStore();
    const service = createSubscribersService(store);
    await service.ensureSubscriber(user, T0);
    expect((await store.get('u1'))?.email).toBe('u1@example.com');
  });
});
