import { describe, expect, it, vi } from 'vitest';
import { buildViewModel, loadFeedView } from '../../src/feed/service.js';
import type { FeedReader } from '../../src/feed/reader.js';
import type {
  FeedItem,
  FeedSnapshot,
  FetchStatus,
  SourceKind,
  SourceState,
} from '../../src/feed/types.js';

const NOW = new Date('2026-05-10T03:00:00Z'); // JST 2026-05-10 12:00

function item(
  source: SourceKind,
  n: number,
  date: string,
  firstSeenAt = '2026-05-01T00:00:00Z',
): FeedItem {
  return {
    url: `https://equal-love.jp/${source}/detail/${String(n).padStart(4, '0')}`,
    title: `t${n}`,
    date,
    category: 'c',
    source,
    firstSeenAt,
    lastSeenAt: firstSeenAt,
  };
}

function state(
  source: SourceKind,
  status: FetchStatus = 'ok',
  lastSuccessAt: string | null = '2026-05-10T01:00:00Z',
): SourceState {
  return {
    source,
    status,
    lastAttemptAt: lastSuccessAt ?? undefined,
    lastSuccessAt: lastSuccessAt ?? undefined,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

function snap(
  items: FeedItem[],
  sources?: SourceState[],
  mode: FeedSnapshot['mode'] | null = 'enabled',
) {
  return {
    mode: mode ?? undefined,
    items,
    sources: sources ?? [state('news'), state('schedule')],
  } as FeedSnapshot;
}

describe('buildViewModel state decision', () => {
  it('is disabled when mode is undefined or disabled', () => {
    expect(buildViewModel(snap([], undefined, null), 'news', NOW)).toEqual({
      kind: 'disabled',
    });
    expect(
      buildViewModel(snap([item('news', 1, '2026-05-01')], undefined, 'disabled'), 'news', NOW),
    ).toEqual({ kind: 'disabled' });
  });

  it('is no_data without lastSuccessAt, even with items', () => {
    const s = snap([item('news', 1, '2026-05-01')], [state('news', 'never', null)]);
    expect(buildViewModel(s, 'news', NOW)).toEqual({ kind: 'no_data' });
    expect(buildViewModel(snap([], []), 'news', NOW)).toEqual({ kind: 'no_data' });
  });

  it('is empty with zero items and keeps lastFetchedAt', () => {
    expect(buildViewModel(snap([]), 'news', NOW)).toEqual({
      kind: 'empty',
      lastFetchedAt: '2026-05-10T01:00:00Z',
      lastFetchFailed: false,
    });
  });
});

describe('buildViewModel news', () => {
  it('sorts by date desc then firstSeenAt desc', () => {
    const a = item('news', 1, '2026-05-01', '2026-05-01T00:00:00Z');
    const b = item('news', 2, '2026-05-03');
    const c = item('news', 3, '2026-05-01', '2026-05-02T00:00:00Z');
    const vm = buildViewModel(snap([a, b, c, item('schedule', 9, '2026-06-01')]), 'news', NOW);
    expect(vm.kind === 'items' && vm.items.map((i) => i.title)).toEqual(['t2', 't3', 't1']);
  });

  it('limits to 30, dropping the oldest', () => {
    const items = Array.from({ length: 31 }, (_, i) =>
      item('news', i, `2026-04-${String(i + 1).padStart(2, '0')}`),
    );
    const vm = buildViewModel(snap(items), 'news', NOW);
    expect(vm.kind).toBe('items');
    if (vm.kind !== 'items') return;
    expect(vm.items).toHaveLength(30);
    expect(vm.items.map((i) => i.title)).not.toContain('t0');
  });

  it('flags failed and parse_error per source, with last success time', () => {
    for (const status of ['failed', 'parse_error'] as const) {
      const vm = buildViewModel(
        snap([item('news', 1, '2026-05-01')], [state('news', status), state('schedule')]),
        'news',
        NOW,
      );
      expect(vm).toMatchObject({
        kind: 'items',
        lastFetchedAt: '2026-05-10T01:00:00Z',
        lastFetchFailed: true,
      });
    }
  });
});

describe('buildViewModel schedule', () => {
  it('includes today, excludes yesterday, sorts asc with url tiebreak', () => {
    const items = [
      item('schedule', 3, '2026-05-12'),
      item('schedule', 2, '2026-05-10'),
      item('schedule', 1, '2026-05-10'),
      item('schedule', 4, '2026-05-09'),
      item('news', 5, '2026-05-11'),
    ];
    const vm = buildViewModel(snap(items), 'schedule', NOW);
    expect(vm.kind === 'items' && vm.items.map((i) => i.title)).toEqual(['t1', 't2', 't3']);
  });

  it('is empty when all are past', () => {
    const vm = buildViewModel(snap([item('schedule', 1, '2026-05-09')]), 'schedule', NOW);
    expect(vm).toMatchObject({ kind: 'empty', lastFetchFailed: false });
  });

  it('limits to 30, dropping the farthest', () => {
    const items = Array.from({ length: 31 }, (_, i) =>
      item('schedule', i, `2026-06-${String(i + 1).padStart(2, '0')}`),
    );
    const vm = buildViewModel(snap(items), 'schedule', NOW);
    expect(vm.kind).toBe('items');
    if (vm.kind !== 'items') return;
    expect(vm.items).toHaveLength(30);
    expect(vm.items.map((i) => i.title)).not.toContain('t30');
    expect(vm.items[0]?.title).toBe('t0');
  });

  it('is unaffected by a news failure', () => {
    const s = snap(
      [item('schedule', 1, '2026-05-11')],
      [state('news', 'failed', null), state('schedule')],
    );
    expect(buildViewModel(s, 'schedule', NOW)).toMatchObject({
      kind: 'items',
      lastFetchFailed: false,
    });
    expect(buildViewModel(s, 'news', NOW)).toEqual({ kind: 'no_data' });
  });

  it('uses the JST date boundary (UTC 15:00)', () => {
    const items = [item('schedule', 1, '2026-05-10'), item('schedule', 2, '2026-05-11')];
    const before = buildViewModel(snap(items), 'schedule', new Date('2026-05-10T14:59:59Z'));
    const after = buildViewModel(snap(items), 'schedule', new Date('2026-05-10T15:00:00Z'));
    expect(before.kind === 'items' && before.items).toHaveLength(2);
    expect(after.kind === 'items' && after.items.map((i) => i.title)).toEqual(['t2']);
  });
});

describe('loadFeedView', () => {
  it('returns the built view model', async () => {
    const reader: FeedReader = { readSnapshot: () => Promise.resolve(snap([])) };
    expect(await loadFeedView(reader, 'news', NOW)).toMatchObject({ kind: 'empty' });
  });

  it('returns error and logs without leaking on read failure', async () => {
    const reader: FeedReader = { readSnapshot: () => Promise.reject(new Error('boom')) };
    const logger = { error: vi.fn() };
    expect(await loadFeedView(reader, 'news', NOW, logger)).toEqual({ kind: 'error' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]?.[1]).toBe('feed.read.failed');
  });

  it('returns error without a logger', async () => {
    const reader: FeedReader = { readSnapshot: () => Promise.reject(new Error('x')) };
    expect(await loadFeedView(reader, 'schedule', NOW)).toEqual({ kind: 'error' });
  });
});
