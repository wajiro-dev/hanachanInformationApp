import { describe, expect, it, vi } from 'vitest';
import type { FeedItem, FeedReader, FeedSnapshot } from '../../../src/feed/index.js';
import type { MailResult, Mailer } from '../../../src/notification/detector/mailer.js';
import {
  runNotification,
  type RunDeps,
} from '../../../src/notification/detector/run-notification.js';
import { createMemoryNotificationStore } from '../../../src/notification/memory-store.js';
import { createUnsubscribeTokens } from '../../../src/notification/unsubscribe-token.js';
import { subscriber } from '../store-contract.js';

const NOW = new Date('2026-12-13T22:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

const item = (
  source: 'news' | 'schedule',
  id: number,
  overrides: Partial<FeedItem> = {},
): FeedItem => ({
  url: `https://equal-love.jp/${source}/detail/${id}`,
  title: `${source} ${id}`,
  date: source === 'schedule' ? '2026-12-14' : '2026-12-10',
  category: 'LIVE',
  source,
  firstSeenAt: hoursAgo(2),
  lastSeenAt: hoursAgo(1),
  ...overrides,
});

const okState = (source: 'news' | 'schedule') => ({
  source,
  status: 'ok' as const,
  lastAttemptAt: hoursAgo(1),
  lastSuccessAt: hoursAgo(1),
  consecutiveFailures: 0,
  nextAttemptAt: undefined,
});

function setup(
  options: {
    items?: FeedItem[];
    mailResults?: MailResult[];
    enabled?: boolean;
    contact?: string | undefined;
    remainingMs?: () => number;
  } = {},
) {
  const store = createMemoryNotificationStore();
  let items = options.items ?? [];
  const snapshot = (): FeedSnapshot => ({
    mode: 'enabled',
    items,
    sources: [okState('news'), okState('schedule')],
  });
  const reader: FeedReader = { readSnapshot: vi.fn(async () => snapshot()) };
  const results = [...(options.mailResults ?? [])];
  const send = vi.fn(async () => results.shift() ?? ({ ok: true, messageId: 'm' } as MailResult));
  const mailer: Mailer = { send };
  const sleep = vi.fn(async () => undefined);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const readSettings = vi.fn(async () => ({
    enabled: options.enabled ?? true,
    contact: 'contact' in options ? options.contact : 'ops@example.com',
    unsubscribeSecret: 's3cret',
  }));
  const deps: RunDeps = {
    flags: { readSettings },
    reader,
    store,
    mailer,
    createTokens: (secret) => createUnsubscribeTokens({ getSecret: async () => secret }),
    siteBaseUrl: 'https://example.cloudfront.net',
    sendIntervalMs: 1000,
    sleep,
    now: () => NOW,
    logger,
    ...(options.remainingMs === undefined ? {} : { remainingMs: options.remainingMs }),
  };
  return {
    store,
    reader,
    send,
    sleep,
    logger,
    deps,
    setItems: (next: FeedItem[]) => {
      items = next;
    },
  };
}

const recipientsOf = (send: ReturnType<typeof setup>['send']) =>
  send.mock.calls.map(
    (call) => (call as unknown as [{ userId: string; mail: { subject: string } }])[0],
  );

async function addUsers(store: ReturnType<typeof setup>['store'], ...ids: string[]) {
  for (const id of ids) await store.createIfAbsent(subscriber(id, { enabledSince: hoursAgo(100) }));
}

describe('runNotification', () => {
  it('sends one mail per event to every ON user, and not twice on a repeated run', async () => {
    const ctx = setup({ items: [item('news', 1)] });
    await addUsers(ctx.store, 'u1', 'u2');
    await runNotification(ctx.deps); // baseline only
    expect(ctx.send).not.toHaveBeenCalled();

    ctx.setItems([item('news', 1), item('news', 2), item('schedule', 3)]);
    const summary = await runNotification(ctx.deps);
    expect(summary).toMatchObject({ status: 'completed', detected: 2, sent: 4, done: 2 });
    const calls = recipientsOf(ctx.send);
    expect(calls).toHaveLength(4);
    expect(calls.filter((c) => c.mail.subject.startsWith('【新着】'))).toHaveLength(2);
    expect(calls.filter((c) => c.mail.subject.startsWith('【今日の予定】'))).toHaveLength(2);
    expect(await ctx.store.listPending()).toEqual([]);

    await runNotification(ctx.deps);
    expect(ctx.send).toHaveBeenCalledTimes(4);
  });

  it('does not send to OFF users and completes events with no recipients', async () => {
    const ctx = setup({ items: [] });
    await ctx.store.createIfAbsent(
      subscriber('off', { enabled: false, enabledSince: hoursAgo(100) }),
    );
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    const summary = await runNotification(ctx.deps);
    expect(ctx.send).not.toHaveBeenCalled();
    expect(summary.done).toBe(1);
    expect(await ctx.store.listPending()).toEqual([]);
  });

  it('expires stale NEWS and yesterday schedules without sending them', async () => {
    const ctx = setup();
    await addUsers(ctx.store, 'u1');
    await ctx.store.putBaseline('news', NOW);
    for (const [id, source, date, firstSeenAt] of [
      ['n-old', 'news', '2026-12-01', hoursAgo(49)],
      ['s-old', 'schedule', '2026-12-13', hoursAgo(30)],
    ] as const)
      await ctx.store.putEventIfAbsent({
        eventId: id,
        url: `https://equal-love.jp/${source}/detail/9`,
        title: id,
        date,
        category: 'LIVE',
        source,
        firstSeenAt,
        detectedAt: hoursAgo(30),
        state: 'pending',
      });
    const summary = await runNotification(ctx.deps);
    expect(summary.expired).toBe(2);
    expect(ctx.send).not.toHaveBeenCalled();
    expect(await ctx.store.listPending()).toEqual([]);
  });

  it('touches neither the feed nor SES when disabled or when contact is missing', async () => {
    for (const options of [{ enabled: false }, { contact: undefined }]) {
      const ctx = setup({ items: [item('news', 1)], ...options });
      const summary = await runNotification(ctx.deps);
      expect(summary.status).toBe('disabled');
      expect(ctx.reader.readSnapshot).not.toHaveBeenCalled();
      expect(ctx.send).not.toHaveBeenCalled();
    }
  });

  it('respects the send limit and the interval, leaving the rest pending', async () => {
    const ctx = setup({ items: [] });
    for (let i = 0; i < 205; i += 1)
      await ctx.store.createIfAbsent(subscriber(`u${i}`, { enabledSince: hoursAgo(100) }));
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    const summary = await runNotification(ctx.deps);
    expect(ctx.send).toHaveBeenCalledTimes(200);
    expect(summary).toMatchObject({ status: 'stopped', stopReason: 'send_limit', done: 0 });
    expect(ctx.sleep.mock.calls.filter((c) => (c as unknown[])[0] === 1000)).toHaveLength(200);
    expect(await ctx.store.listPending()).toHaveLength(1);

    const next = await runNotification(ctx.deps);
    expect(ctx.send).toHaveBeenCalledTimes(205);
    expect(next.done).toBe(1);
  });

  it('stops when the remaining time is short', async () => {
    const ctx = setup({ items: [], remainingMs: () => 10_000 });
    await addUsers(ctx.store, 'u1');
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    const summary = await runNotification(ctx.deps);
    expect(summary).toMatchObject({ status: 'stopped', stopReason: 'time' });
    expect(ctx.send).not.toHaveBeenCalled();
  });

  it('stops sending after a throttle and resumes next run', async () => {
    const ctx = setup({ items: [], mailResults: [{ ok: false, kind: 'throttled' }] });
    await addUsers(ctx.store, 'u1', 'u2');
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    const summary = await runNotification(ctx.deps);
    expect(summary).toMatchObject({ status: 'stopped', stopReason: 'throttled' });
    expect(ctx.send).toHaveBeenCalledTimes(1);
    const next = await runNotification(ctx.deps);
    expect(next.sent).toBe(2);
  });

  it("keeps sending to other users after one user's permanent failure", async () => {
    const ctx = setup({ items: [], mailResults: [{ ok: false, kind: 'permanent' }] });
    await addUsers(ctx.store, 'u1', 'u2');
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    const summary = await runNotification(ctx.deps);
    expect(summary).toMatchObject({ failed: 1, sent: 1, done: 1 });
  });

  it('does not log email addresses', async () => {
    const ctx = setup({ items: [] });
    await addUsers(ctx.store, 'u1');
    await runNotification(ctx.deps);
    ctx.setItems([item('news', 1)]);
    await runNotification(ctx.deps);
    const logged = JSON.stringify([
      ...ctx.logger.info.mock.calls,
      ...ctx.logger.warn.mock.calls,
      ...ctx.logger.error.mock.calls,
    ]);
    expect(logged).not.toContain('@example.com');
  });
});
