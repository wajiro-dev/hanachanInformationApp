import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { nextAttemptAt } from '../../../src/feed/collector/backoff.js';
import type { FetchOutcome, HttpFetcher } from '../../../src/feed/collector/http-fetcher.js';
import { createNewsAdapter } from '../../../src/feed/collector/news-adapter.js';
import { runCollection, type CollectionDeps } from '../../../src/feed/collector/run-collection.js';
import { createScheduleAdapter } from '../../../src/feed/collector/schedule-adapter.js';
import type { SourceAdapter } from '../../../src/feed/collector/source-adapter.js';
import { MIN_ATTEMPT_GAP_MS, SOURCE_URLS } from '../../../src/feed/policy.js';
import { createMemoryFeedStore } from '../../../src/feed/memory-store.js';
import type { FeedWriter } from '../../../src/feed/reader.js';
import type { AutoFetchMode, SourceKind, SourceState } from '../../../src/feed/types.js';

const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const NOW = new Date('2026-05-01T03:00:00.000Z');
const ok = (body: string): FetchOutcome => ({ ok: true, body });

interface Harness {
  deps: CollectionDeps;
  store: ReturnType<typeof createMemoryFeedStore>;
  writer: FeedWriter;
  fetcher: { fetchPage: ReturnType<typeof vi.fn>; isAllowed: ReturnType<typeof vi.fn> };
  createFetcher: ReturnType<typeof vi.fn>;
  logger: {
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  upsert: ReturnType<typeof vi.fn>;
}

function setup(
  options: {
    mode?: AutoFetchMode | Error;
    contact?: string | undefined;
    pages?: Partial<Record<string, FetchOutcome | Error>>;
    allowed?: boolean;
    adapters?: readonly SourceAdapter[];
    now?: Date;
  } = {},
): Harness {
  const store = createMemoryFeedStore();
  const upsert = vi.fn(store.upsertItems.bind(store));
  const writer: FeedWriter = {
    readSources: () => store.readSources(),
    putGate: (mode, at) => store.putGate(mode, at),
    upsertItems: upsert,
    putSourceState: (state) => store.putSourceState(state),
  };
  const pages = options.pages ?? {
    [SOURCE_URLS.news]: ok(fixture('news.html')),
    [SOURCE_URLS.schedule]: ok(fixture('schedule.html')),
  };
  const fetcher = {
    fetchPage: vi.fn((url: string) => {
      const page = pages[url] ?? { ok: false, reason: 'network' };
      return page instanceof Error ? Promise.reject(page) : Promise.resolve(page);
    }),
    isAllowed: vi.fn(() => Promise.resolve(options.allowed ?? true)),
  };
  const createFetcher = vi.fn<(contact: string) => HttpFetcher>(() => fetcher);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const mode = options.mode ?? 'enabled';
  const deps: CollectionDeps = {
    now: () => options.now ?? NOW,
    writer,
    createFetcher,
    readAutoFetchMode: () => (mode instanceof Error ? Promise.reject(mode) : Promise.resolve(mode)),
    readContact: () => Promise.resolve('contact' in options ? options.contact : 'ops@example.com'),
    adapters: options.adapters ?? [createNewsAdapter(), createScheduleAdapter()],
    logger,
  };
  return { deps, store, writer, fetcher, createFetcher, logger, upsert };
}

const stateOf = async (h: Harness, source: SourceKind): Promise<SourceState> => {
  const states = await h.store.readSources();
  const found = states.find((s) => s.source === source);
  if (found === undefined) throw new Error('missing state');
  return found;
};
const mode = async (h: Harness): Promise<AutoFetchMode | undefined> =>
  (await h.store.readSnapshot(NOW)).mode;
const messages = (fn: ReturnType<typeof vi.fn>): unknown[] => fn.mock.calls.map((c) => c[1]);

describe('runCollection', () => {
  it('無効のときはゲートを無効で記録し、外部アクセスしない(4.1, 5.2)', async () => {
    const h = setup({ mode: 'disabled' });
    await runCollection(h.deps);
    expect(h.createFetcher).not.toHaveBeenCalled();
    expect(h.fetcher.fetchPage).not.toHaveBeenCalled();
    expect(await mode(h)).toBe('disabled');
  });

  it('モード読み取りが例外でも無効扱いで外部アクセスしない(5.3)', async () => {
    const h = setup({ mode: new Error('ssm down') });
    await runCollection(h.deps);
    expect(h.createFetcher).not.toHaveBeenCalled();
    expect(await mode(h)).toBe('disabled');
  });

  it('連絡先なしは無効で記録し、警告ログを出して外部アクセスしない(4.3)', async () => {
    const h = setup({ contact: undefined });
    await runCollection(h.deps);
    expect(h.createFetcher).not.toHaveBeenCalled();
    expect(await mode(h)).toBe('disabled');
    expect(messages(h.logger.warn)).toContain('feed.contact.missing');
  });

  it('有効なら対象の項目だけを保存し、状態を ok にする(2.9, 6.1)', async () => {
    const h = setup();
    await runCollection(h.deps);
    expect(await mode(h)).toBe('enabled');
    expect(h.createFetcher).toHaveBeenCalledWith('ops@example.com');
    const news = createNewsAdapter().parse(fixture('news.html')).items;
    const schedule = createScheduleAdapter().parse(fixture('schedule.html')).items;
    const saved = h.upsert.mock.calls.flatMap((c) => (c[1] as { url: string }[]).map((i) => i.url));
    const savedAll = new Map(
      h.upsert.mock.calls.map((c) => [c[0] as string, c[1] as { title: string }[]]),
    );
    expect(savedAll.get('news')?.length).toBeGreaterThan(0);
    expect(savedAll.get('news')?.length).toBeLessThanOrEqual(news.length);
    expect(savedAll.get('schedule')?.length).toBeLessThanOrEqual(schedule.length);
    for (const title of [...(savedAll.get('news') ?? []), ...(savedAll.get('schedule') ?? [])]) {
      expect(title.title).toBeTypeOf('string');
    }
    expect(saved.length).toBeGreaterThan(0);
    for (const kind of ['news', 'schedule'] as const) {
      expect(await stateOf(h, kind)).toEqual({
        source: kind,
        status: 'ok',
        lastAttemptAt: NOW.toISOString(),
        lastSuccessAt: NOW.toISOString(),
        consecutiveFailures: 0,
        nextAttemptAt: undefined,
      });
    }
    const okLog = h.logger.info.mock.calls.find((c) => c[1] === 'feed.fetch.ok');
    expect(okLog?.[0]).toMatchObject({
      source: 'news',
      fetched: news.length,
      target: savedAll.get('news')?.length,
      excluded: news.length - (savedAll.get('news')?.length ?? 0),
    });
    expect(messages(h.logger.info)).toContain('feed.item.unreadable');
  });

  it('対象外の項目は保存せず、除外件数をログに出す(2.4-2.8)', async () => {
    const mk = (n: number, title: string) => ({
      url: `https://equal-love.jp/news/detail/${String(n)}`,
      title,
      date: '2026-05-01',
      category: 'NEWS',
    });
    const adapter: SourceAdapter = {
      kind: 'news',
      url: SOURCE_URLS.news,
      parse: () => ({
        items: [mk(1, '新曲 ※大場花菜'), mk(2, 'ライブ ※他メンバー'), mk(3, '全体のお知らせ')],
        issues: [],
      }),
    };
    const h = setup({ adapters: [adapter], pages: { [SOURCE_URLS.news]: ok('x') } });
    await runCollection(h.deps);
    const saved = (h.upsert.mock.calls[0]?.[1] as { url: string }[]).map((i) => i.url);
    expect(saved).toEqual([mk(1, '').url, mk(3, '').url]);
    expect(h.logger.info.mock.calls.find((c) => c[1] === 'feed.fetch.ok')?.[0]).toMatchObject({
      fetched: 3,
      target: 2,
      excluded: 1,
    });
  });

  it('0件解析は項目を更新せず parse_error にして失敗回数を増やす(2.9, 6.4)', async () => {
    const h = setup({
      pages: {
        [SOURCE_URLS.news]: ok('<html></html>'),
        [SOURCE_URLS.schedule]: ok('<html></html>'),
      },
    });
    await runCollection(h.deps);
    expect(h.upsert).not.toHaveBeenCalled();
    const state = await stateOf(h, 'news');
    expect(state.status).toBe('parse_error');
    expect(state.consecutiveFailures).toBe(1);
    expect(state.nextAttemptAt).toBe(nextAttemptAt(NOW, 1, MIN_ATTEMPT_GAP_MS));
    expect(messages(h.logger.warn)).toContain('feed.parse.empty');
  });

  it('robots 禁止なら取得せず、失敗回数を増やさない(4.3, 6.5)', async () => {
    const h = setup({ allowed: false });
    await runCollection(h.deps);
    expect(h.fetcher.fetchPage).not.toHaveBeenCalled();
    const state = await stateOf(h, 'news');
    expect(state.status).toBe('robots_blocked');
    expect(state.consecutiveFailures).toBe(0);
    expect(messages(h.logger.warn)).toContain('feed.robots.blocked');
  });

  it('連続失敗で次回試行時刻が延びる。成功時の lastSuccessAt は失敗後も保持される(4.2, 6.4)', async () => {
    const h = setup();
    await runCollection(h.deps);
    const first = await stateOf(h, 'news');
    h.fetcher.fetchPage.mockResolvedValue({ ok: false, reason: 'http_error', status: 500 });
    const t1 = new Date(NOW.getTime() + MIN_ATTEMPT_GAP_MS + 1000);
    await runCollection({ ...h.deps, now: () => t1 });
    const s1 = await stateOf(h, 'news');
    expect(s1.status).toBe('failed');
    expect(s1.consecutiveFailures).toBe(1);
    expect(s1.lastSuccessAt).toBe(first.lastSuccessAt);
    expect(s1.nextAttemptAt).toBe(nextAttemptAt(t1, 1, MIN_ATTEMPT_GAP_MS));
    const t2 = new Date(Date.parse(s1.nextAttemptAt ?? '') + 1000);
    await runCollection({ ...h.deps, now: () => t2 });
    const s2 = await stateOf(h, 'news');
    expect(s2.consecutiveFailures).toBe(2);
    expect(s2.nextAttemptAt).toBe(nextAttemptAt(t2, 2, MIN_ATTEMPT_GAP_MS));
    expect(Date.parse(s2.nextAttemptAt ?? '') - t2.getTime()).toBeGreaterThan(
      Date.parse(s1.nextAttemptAt ?? '') - t1.getTime(),
    );
    expect(messages(h.logger.warn)).toContain('feed.fetch.failed');
  });

  it('最小間隔内の再実行では取得せず状態も変えない(4.2)', async () => {
    const h = setup();
    await runCollection(h.deps);
    const before = await stateOf(h, 'news');
    h.fetcher.fetchPage.mockClear();
    h.fetcher.isAllowed.mockClear();
    await runCollection({ ...h.deps, now: () => new Date(NOW.getTime() + 60 * 60 * 1000) });
    expect(h.fetcher.fetchPage).not.toHaveBeenCalled();
    expect(h.fetcher.isAllowed).not.toHaveBeenCalled();
    expect(await stateOf(h, 'news')).toEqual(before);
  });

  it('nextAttemptAt が未来なら飛ばす(6.4)', async () => {
    const h = setup();
    await h.store.putSourceState({
      source: 'news',
      status: 'failed',
      lastAttemptAt: new Date(NOW.getTime() - MIN_ATTEMPT_GAP_MS - 1000).toISOString(),
      lastSuccessAt: undefined,
      consecutiveFailures: 3,
      nextAttemptAt: new Date(NOW.getTime() + 1000).toISOString(),
    });
    await runCollection(h.deps);
    expect(h.fetcher.fetchPage).not.toHaveBeenCalledWith(SOURCE_URLS.news);
    expect(h.fetcher.fetchPage).toHaveBeenCalledWith(SOURCE_URLS.schedule);
  });

  it('片方の情報源の失敗がもう一方に影響しない(4.2)', async () => {
    const h = setup({
      pages: {
        [SOURCE_URLS.news]: { ok: false, reason: 'timeout' },
        [SOURCE_URLS.schedule]: ok(fixture('schedule.html')),
      },
    });
    await runCollection(h.deps);
    expect((await stateOf(h, 'news')).status).toBe('failed');
    expect((await stateOf(h, 'schedule')).status).toBe('ok');
    expect(h.upsert.mock.calls.map((c) => c[0])).toEqual(['schedule']);
  });

  it('例外が出ても他の情報源は処理される(4.2)', async () => {
    const h = setup({
      pages: {
        [SOURCE_URLS.news]: new Error('boom'),
        [SOURCE_URLS.schedule]: ok(fixture('schedule.html')),
      },
    });
    await runCollection(h.deps);
    const news = await stateOf(h, 'news');
    expect(news.status).toBe('failed');
    expect(news.consecutiveFailures).toBe(1);
    expect((await stateOf(h, 'schedule')).status).toBe('ok');
    expect(messages(h.logger.error)).toContain('feed.fetch.failed');
  });
});
