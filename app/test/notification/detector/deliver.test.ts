import { describe, expect, it, vi } from 'vitest';
import { deliverToUser } from '../../../src/notification/detector/deliver.js';
import type { MailResult, Mailer } from '../../../src/notification/detector/mailer.js';
import { createMemoryNotificationStore } from '../../../src/notification/memory-store.js';
import { event, subscriber } from '../store-contract.js';

const NOW = new Date('2026-12-13T22:00:00.000Z');
const mail = { subject: 's', text: 't', html: 'h', unsubscribeUrl: 'u' };

function setup(results: MailResult[]) {
  const store = createMemoryNotificationStore();
  const queue = [...results];
  const send = vi.fn(async () => queue.shift() ?? ({ ok: true, messageId: 'm' } as MailResult));
  const mailer: Mailer = { send };
  const sleep = vi.fn(async () => undefined);
  const logger = { info: vi.fn(), warn: vi.fn() };
  const deps = {
    store,
    mailer,
    compose: () => Promise.resolve(mail),
    sleep,
    now: () => NOW,
    logger,
  };
  return { store, send, sleep, logger, deps };
}

const ok: MailResult = { ok: true, messageId: 'm1' };
const transient: MailResult = { ok: false, kind: 'transient' };

describe('deliverToUser', () => {
  it('sends once and records sent; does not resend afterwards', async () => {
    const { deps, store, send } = setup([ok]);
    const user = subscriber('u1');
    const result = await deliverToUser(deps, event('e1'), user, undefined);
    expect(result).toEqual({ outcome: 'sent', sends: 1 });
    const [delivery] = await store.listDeliveries('e1');
    expect(delivery).toMatchObject({ status: 'sent', attempts: 1 });
    const again = await deliverToUser(deps, event('e1'), user, delivery);
    expect(again.outcome).toBe('skipped');
    const noContext = await deliverToUser(deps, event('e1'), user, undefined);
    expect(noContext.outcome).toBe('skipped');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('cannot claim a sending delivery within its lease, but resumes after it expires', async () => {
    const { deps, store, send } = setup([ok]);
    await store.claimDelivery('e1', 'u1', NOW, new Date(NOW.getTime() + 600_000));
    const [sending] = await store.listDeliveries('e1');
    const user = subscriber('u1');
    expect((await deliverToUser(deps, event('e1'), user, sending)).outcome).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
    const late = { ...deps, now: () => new Date(NOW.getTime() + 600_001) };
    expect((await deliverToUser(late, event('e1'), user, sending)).outcome).toBe('sent');
  });

  it('retries transient failures within the run with 5s and 30s waits', async () => {
    const { deps, sleep, send } = setup([transient, transient, ok]);
    const result = await deliverToUser(deps, event('e1'), subscriber('u1'), undefined);
    expect(result.outcome).toBe('sent');
    expect(send).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => (c as unknown[])[0])).toEqual([5000, 30000]);
  });

  it('defers exhausted NEWS to the next morning and gives up exhausted SCHEDULE', async () => {
    const news = setup([transient, transient, transient]);
    const n = await deliverToUser(news.deps, event('e1'), subscriber('u1'), undefined);
    expect(n.outcome).toBe('retry');
    const [retry] = await news.store.listDeliveries('e1');
    expect(retry).toMatchObject({ status: 'retry', attempts: 3 });
    expect(retry?.nextAttemptAt).toBeDefined();

    const sched = setup([transient, transient, transient]);
    const s = await deliverToUser(
      sched.deps,
      event('s1', { source: 'schedule' }),
      subscriber('u1'),
      undefined,
    );
    expect(s.outcome).toBe('gave_up');
    expect((await sched.store.listDeliveries('s1'))[0]?.status).toBe('gave_up');
    expect(sched.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'notification.delivery.gave_up' }),
      expect.any(String),
    );
  });

  it('gives up a NEWS delivery once total attempts reach the limit', async () => {
    const { deps, store } = setup([transient, transient, transient]);
    await store.claimDelivery(
      'e1',
      'u1',
      new Date(NOW.getTime() - 86_400_000),
      new Date(NOW.getTime() - 1),
    );
    await store.finishDelivery('e1', 'u1', { status: 'retry', attempts: 3 });
    const [existing] = await store.listDeliveries('e1');
    const result = await deliverToUser(deps, event('e1'), subscriber('u1'), existing);
    expect(result.outcome).toBe('gave_up');
    expect((await store.listDeliveries('e1'))[0]).toMatchObject({ status: 'gave_up', attempts: 6 });
  });

  it('records permanent failures without retrying', async () => {
    const { deps, send, store } = setup([{ ok: false, kind: 'permanent' }]);
    const result = await deliverToUser(deps, event('e1'), subscriber('u1'), undefined);
    expect(result.outcome).toBe('failed');
    expect(send).toHaveBeenCalledTimes(1);
    expect((await store.listDeliveries('e1'))[0]?.status).toBe('failed');
  });

  it.each(['throttled', 'account'] as const)(
    'returns %s to retry without counting an attempt and signals abort',
    async (kind) => {
      const { deps, store } = setup([{ ok: false, kind }]);
      const result = await deliverToUser(deps, event('e1'), subscriber('u1'), undefined);
      expect(result.outcome).toBe('abort');
      expect((await store.listDeliveries('e1'))[0]).toMatchObject({ status: 'retry', attempts: 0 });
    },
  );

  it('never logs the email address', async () => {
    const { deps, logger } = setup([{ ok: false, kind: 'permanent' }]);
    await deliverToUser(deps, event('e1'), subscriber('u1'), undefined);
    const logged = JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls]);
    expect(logged).not.toContain('@example.com');
    expect(logged).toContain('u1');
  });
});
