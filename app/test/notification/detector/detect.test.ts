import { describe, expect, it, vi } from 'vitest';
import type { FeedItem, FeedSnapshot, SourceState } from '../../../src/feed/index.js';
import { detectFromReader, detectNewEvents } from '../../../src/notification/detector/detect.js';
import { createMemoryNotificationStore } from '../../../src/notification/memory-store.js';
import { eventIdFor } from '../../../src/notification/policy.js';

const NOW = new Date('2026-12-13T22:00:00.000Z');
const TODAY = '2026-12-14';
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

const state = (source: 'news' | 'schedule', ok = true): SourceState => ({
  source,
  status: ok ? 'ok' : 'never',
  lastAttemptAt: ok ? hoursAgo(1) : undefined,
  lastSuccessAt: ok ? hoursAgo(1) : undefined,
  consecutiveFailures: 0,
  nextAttemptAt: undefined,
});

const news = (id: number, firstSeenAt = hoursAgo(2)): FeedItem => ({
  url: `https://equal-love.jp/news/detail/${id}`,
  title: `news ${id}`,
  date: '2026-12-10',
  category: 'MEDIA',
  source: 'news',
  firstSeenAt,
  lastSeenAt: hoursAgo(1),
});

const schedule = (id: number, date: string): FeedItem => ({
  url: `https://equal-love.jp/schedule/detail/${id}`,
  title: `schedule ${id}`,
  date,
  category: 'LIVE',
  source: 'schedule',
  firstSeenAt: hoursAgo(10),
  lastSeenAt: hoursAgo(1),
});

const snapshot = (items: FeedItem[], overrides: Partial<FeedSnapshot> = {}): FeedSnapshot => ({
  mode: 'enabled',
  items,
  sources: [state('news'), state('schedule')],
  ...overrides,
});

describe('detectNewEvents', () => {
  it('baselines NEWS on the first run without notifying, then detects only new items', async () => {
    const store = createMemoryNotificationStore();
    const first = await detectNewEvents(snapshot([news(1), news(2)]), store, NOW);
    expect(first.baselined).toEqual(['news']);
    expect(first.newEvents).toEqual([]);
    expect(await store.listPending()).toEqual([]);
    expect(await store.isBaselined('news')).toBe(true);

    const second = await detectNewEvents(snapshot([news(1), news(2), news(3)]), store, NOW);
    expect(second.newEvents.map((e) => e.url)).toEqual(['https://equal-love.jp/news/detail/3']);
    const third = await detectNewEvents(snapshot([news(1), news(2), news(3)]), store, NOW);
    expect(third.newEvents).toEqual([]);
  });

  it('records stale NEWS items as expired without notifying', async () => {
    const store = createMemoryNotificationStore();
    await store.putBaseline('news', NOW);
    const result = await detectNewEvents(
      snapshot([news(1, hoursAgo(49)), news(2, hoursAgo(47))]),
      store,
      NOW,
    );
    expect(result.newEvents.map((e) => e.title)).toEqual(['news 2']);
    expect(
      await store.putEventIfAbsent({
        ...result.newEvents[0]!,
        eventId: eventIdFor('news', news(1).url, ''),
      }),
    ).toBe(false);
  });

  it('selects only schedule items dated today (JST), once per date, and needs no baseline', async () => {
    const store = createMemoryNotificationStore();
    const items = [schedule(1, TODAY), schedule(2, '2026-12-13'), schedule(3, '2026-12-15')];
    const first = await detectNewEvents(snapshot(items), store, NOW);
    expect(first.newEvents.map((e) => e.title)).toEqual(['schedule 1']);
    expect(await store.isBaselined('schedule')).toBe(false);
    const again = await detectNewEvents(snapshot(items), store, NOW);
    expect(again.newEvents).toEqual([]);
  });

  it('detects a rescheduled item only on its new date', async () => {
    const store = createMemoryNotificationStore();
    await detectNewEvents(snapshot([schedule(1, TODAY)]), store, NOW);
    const moved = [schedule(1, '2026-12-16')];
    expect((await detectNewEvents(snapshot(moved), store, NOW)).newEvents).toEqual([]);
    const later = new Date('2026-12-15T22:00:00.000Z');
    expect((await detectNewEvents(snapshot(moved), store, later)).newEvents).toHaveLength(1);
  });

  it('does nothing when auto fetch is not enabled', async () => {
    const store = createMemoryNotificationStore();
    for (const mode of ['disabled', undefined] as const) {
      const result = await detectNewEvents(
        snapshot([news(1), schedule(1, TODAY)], { mode }),
        store,
        NOW,
      );
      expect(result).toEqual({ baselined: [], newEvents: [] });
    }
    expect(await store.isBaselined('news')).toBe(false);
  });

  it('skips a source without any successful fetch', async () => {
    const store = createMemoryNotificationStore();
    const result = await detectNewEvents(
      snapshot([news(1), schedule(1, TODAY)], {
        sources: [state('news', false), state('schedule')],
      }),
      store,
      NOW,
    );
    expect(result.baselined).toEqual([]);
    expect(await store.isBaselined('news')).toBe(false);
    expect(result.newEvents.map((e) => e.source)).toEqual(['schedule']);
  });

  it('ignores items whose url is not an official detail page', async () => {
    const store = createMemoryNotificationStore();
    await store.putBaseline('news', NOW);
    const bad = { ...news(1), url: 'https://evil.example.com/news/detail/1' };
    const result = await detectNewEvents(
      snapshot([bad, { ...schedule(1, TODAY), url: 'javascript:alert(1)' }]),
      store,
      NOW,
    );
    expect(result.newEvents).toEqual([]);
  });

  it('records nothing and fails when the snapshot cannot be read', async () => {
    const store = createMemoryNotificationStore();
    const put = vi.spyOn(store, 'putEventIfAbsent');
    const baseline = vi.spyOn(store, 'putBaseline');
    const reader = { readSnapshot: () => Promise.reject(new Error('dynamo down')) };
    await expect(detectFromReader(reader, store, NOW)).rejects.toThrow('dynamo down');
    expect(put).not.toHaveBeenCalled();
    expect(baseline).not.toHaveBeenCalled();
  });
});
