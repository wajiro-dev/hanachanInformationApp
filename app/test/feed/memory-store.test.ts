import { describe, expect, it } from 'vitest';
import { createMemoryFeedStore } from '../../src/feed/memory-store.js';
import { todayJst } from '../../src/feed/jst.js';
import { feedStoreDefinition } from '../../src/feed/reader.js';
import { createServiceRegistry } from '../../src/services/registry.js';
import type { AppConfig } from '../../src/config/schema.js';
import type { Logger } from 'pino';

const NOW = new Date('2026-05-10T03:00:00Z');

describe('createMemoryFeedStore', () => {
  it('有効状態と、架空の例示項目(NEWS と今日の SCHEDULE)を返す', async () => {
    const snapshot = await createMemoryFeedStore().readSnapshot(NOW);
    expect(snapshot.mode).toBe('enabled');
    expect(snapshot.items.some((i) => i.source === 'news')).toBe(true);
    const schedule = snapshot.items.filter((i) => i.source === 'schedule');
    expect(schedule.some((i) => i.date === todayJst(NOW))).toBe(true);
    expect(snapshot.items.every((i) => i.title.includes('架空'))).toBe(true);
    expect(snapshot.sources.map((s) => s.source).sort()).toEqual(['news', 'schedule']);
    for (const state of snapshot.sources) {
      expect(state).toMatchObject({
        status: 'ok',
        lastSuccessAt: NOW.toISOString(),
        lastAttemptAt: NOW.toISOString(),
        consecutiveFailures: 0,
      });
    }
  });

  it('同じリンクを2回保存しても1件で、firstSeenAt は初回のまま', async () => {
    const store = createMemoryFeedStore();
    const item = {
      url: 'https://equal-love.jp/news/detail/999',
      title: 'a',
      date: '2026-05-01',
      category: 'NEWS',
    };
    await store.upsertItems('news', [item], new Date('2026-05-09T00:00:00Z'));
    await store.upsertItems('news', [{ ...item, title: 'b' }], new Date('2026-05-10T00:00:00Z'));
    const found = (await store.readSnapshot(NOW)).items.filter((i) => i.url === item.url);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      title: 'b',
      firstSeenAt: '2026-05-09T00:00:00.000Z',
      lastSeenAt: '2026-05-10T00:00:00.000Z',
    });
  });

  it('保持期間(30日)を過ぎた項目は返さない', async () => {
    const store = createMemoryFeedStore();
    await store.upsertItems(
      'news',
      [
        {
          url: 'https://equal-love.jp/news/detail/1',
          title: 'old',
          date: '2026-01-01',
          category: 'N',
        },
      ],
      new Date('2026-03-01T00:00:00Z'),
    );
    const items = (await store.readSnapshot(NOW)).items;
    expect(items.find((i) => i.title === 'old')).toBeUndefined();
  });

  it('取得状態とゲートを保存できる', async () => {
    const store = createMemoryFeedStore();
    await store.putGate('disabled', NOW);
    await store.putSourceState({
      source: 'news',
      status: 'failed',
      lastAttemptAt: NOW.toISOString(),
      lastSuccessAt: undefined,
      consecutiveFailures: 2,
      nextAttemptAt: undefined,
    });
    expect((await store.readSnapshot(NOW)).mode).toBe('disabled');
    const sources = await store.readSources();
    expect(sources.find((s) => s.source === 'news')?.consecutiveFailures).toBe(2);
    const news = (await store.readSnapshot(NOW)).sources.find((s) => s.source === 'news');
    expect(news).toMatchObject({ status: 'failed', consecutiveFailures: 2 });
    const schedule = (await store.readSnapshot(NOW)).sources.find((s) => s.source === 'schedule');
    expect(schedule?.status).toBe('ok');
  });
});

describe('feedStoreDefinition', () => {
  it('ローカル接続モードでスナップショットを取得できる', async () => {
    const config = { connectionMode: 'local' } as unknown as AppConfig;
    const registry = createServiceRegistry({ config, logger: {} as Logger });
    const snapshot = await registry.resolve(feedStoreDefinition).readSnapshot(NOW);
    expect(snapshot.mode).toBe('enabled');
  });
});
