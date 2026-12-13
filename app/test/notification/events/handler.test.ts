import { describe, expect, it, vi } from 'vitest';
import { createMemoryNotificationStore } from '../../../src/notification/memory-store.js';
import { createSubscribersService } from '../../../src/notification/subscribers.js';
import {
  createHandler,
  handleDeliveryEvent,
  type SesDeliveryEvent,
} from '../../../src/notification/events/handler.js';
import { subscriber } from '../store-contract.js';

const mailPart = (tags: Record<string, unknown> | undefined) => ({
  timestamp: '2017-08-05T00:40:02.012Z',
  messageId: 'EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000',
  destination: ['recipient@example.com'],
  ...(tags === undefined ? {} : { tags }),
});

const bounce = (bounceType: string, tags?: Record<string, unknown>): SesDeliveryEvent =>
  ({
    id: 'evt-1',
    'detail-type': 'Email Bounced',
    detail: {
      eventType: 'Bounce',
      bounce: { bounceType, bounceSubType: 'General' },
      mail: mailPart(tags),
    },
  }) as SesDeliveryEvent;

const complaint = (tags?: Record<string, unknown>): SesDeliveryEvent =>
  ({
    id: 'evt-2',
    'detail-type': 'Email Complaint Received',
    detail: { eventType: 'Complaint', complaint: { feedbackId: 'f1' }, mail: mailPart(tags) },
  }) as SesDeliveryEvent;

async function setup() {
  const store = createMemoryNotificationStore();
  await store.createIfAbsent(subscriber('u1'));
  const logger = { info: vi.fn(), warn: vi.fn() };
  const deps = {
    subscribers: createSubscribersService(store),
    logger,
    now: () => new Date('2026-12-13T00:00:00.000Z'),
  };
  return { store, logger, deps };
}

describe('delivery events handler', () => {
  it('blocks the user on a permanent bounce (tag as array, per SES documentation)', async () => {
    const { store, deps } = await setup();
    await handleDeliveryEvent(
      bounce('Permanent', { userId: ['u1'], 'ses:configuration-set': ['cs'] }),
      deps,
    );
    expect((await store.get('u1'))?.deliverability).toBe('blocked');
  });

  it('blocks the user on a complaint (tag as plain string)', async () => {
    const { store, deps } = await setup();
    await handleDeliveryEvent(complaint({ userId: 'u1' }), deps);
    expect((await store.get('u1'))?.deliverability).toBe('blocked');
  });

  it('ignores transient bounces', async () => {
    const { store, deps } = await setup();
    await handleDeliveryEvent(bounce('Transient', { userId: ['u1'] }), deps);
    expect((await store.get('u1'))?.deliverability).toBe('ok');
  });

  it('ignores events without a readable tag, logging only a warning', async () => {
    const { store, deps, logger } = await setup();
    for (const tags of [undefined, {}, { userId: [] }, { userId: [123] }, { userId: '' }])
      await handleDeliveryEvent(complaint(tags), deps);
    expect((await store.get('u1'))?.deliverability).toBe('ok');
    expect(logger.warn).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('@example.com');
  });

  it('is idempotent and never logs the email address', async () => {
    const { store, deps, logger } = await setup();
    const event = bounce('Permanent', { userId: ['u1'] });
    await handleDeliveryEvent(event, deps);
    await handleDeliveryEvent(event, deps);
    expect((await store.get('u1'))?.deliverability).toBe('blocked');
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('@example.com');
    expect(JSON.stringify(logger.info.mock.calls)).toContain('u1');
  });

  it('does not fail for an unknown user', async () => {
    const { deps } = await setup();
    await expect(
      handleDeliveryEvent(complaint({ userId: ['nobody'] }), deps),
    ).resolves.toBeUndefined();
  });

  it('validates its environment', async () => {
    await expect(createHandler({ env: {} })(complaint({ userId: ['u1'] }))).rejects.toThrow(
      'NOTIFICATION_TABLE_NAME',
    );
  });
});
