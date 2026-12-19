import { describe, expect, it } from 'vitest';
import { buildGrounding } from '../../src/chatbot/grounding.js';
import { buildViewModel } from '../../src/feed/index.js';
import type { FeedItem, FeedSnapshot, SourceKind, SourceState } from '../../src/feed/index.js';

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
    category: `c${n}`,
    source,
    firstSeenAt,
    lastSeenAt: firstSeenAt,
  };
}

function state(
  source: SourceKind,
  lastSuccessAt: string | undefined,
  status: SourceState['status'] = 'ok',
): SourceState {
  return {
    source,
    status,
    lastAttemptAt: lastSuccessAt,
    lastSuccessAt,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

const NEWS_AT = '2026-05-10T01:00:00Z';
const SCHEDULE_AT = '2026-05-10T02:00:00Z';

function snapshot(
  items: FeedItem[],
  sources: SourceState[],
  mode: FeedSnapshot['mode'] = 'enabled',
): FeedSnapshot {
  return { mode, items, sources };
}

const bothItems = [
  item('news', 1, '2026-05-01'),
  item('news', 2, '2026-05-08'),
  item('schedule', 3, '2026-05-20'),
  item('schedule', 4, '2026-05-12'),
  item('schedule', 5, '2026-05-01'), // 過去分は画面に出ない
];

describe('buildGrounding', () => {
  it('選ばれる項目と順序が画面(buildViewModel)と同じで、N1 から連番の ID が付く', () => {
    const snap = snapshot(bothItems, [state('news', NEWS_AT), state('schedule', SCHEDULE_AT)]);
    const grounding = buildGrounding(snap, NOW);
    const news = buildViewModel(snap, 'news', NOW);
    const schedule = buildViewModel(snap, 'schedule', NOW);
    if (news.kind !== 'items' || schedule.kind !== 'items') throw new Error('unexpected');
    expect(grounding?.items.map((i) => i.url)).toEqual(
      [...news.items, ...schedule.items].map((i) => i.url),
    );
    expect(grounding?.items.map((i) => i.id)).toEqual(['N1', 'N2', 'N3', 'N4']);
    expect(grounding?.items.map((i) => i.source)).toEqual(['news', 'news', 'schedule', 'schedule']);
    expect(grounding?.items[0]).toEqual({
      id: 'N1',
      source: 'news',
      title: 't2',
      date: '2026-05-08',
      category: 'c2',
      url: 'https://equal-love.jp/news/detail/0002',
    });
    expect(grounding?.items[2]?.title).toBe('t4');
    expect(grounding?.unavailableSources).toEqual([]);
    expect(grounding?.dataAsOf).toEqual({ news: NEWS_AT, schedule: SCHEDULE_AT });
  });

  it('項目のキーは 4 要素と識別子・種別だけで、本文・画像を持たない', () => {
    const snap = snapshot(bothItems, [state('news', NEWS_AT), state('schedule', SCHEDULE_AT)]);
    for (const g of buildGrounding(snap, NOW)?.items ?? []) {
      expect(Object.keys(g).sort()).toEqual(['category', 'date', 'id', 'source', 'title', 'url']);
    }
  });

  it('SCHEDULE が未取得なら NEWS だけを返し、取得できなかった取得元を記録する', () => {
    const snap = snapshot(bothItems, [
      state('news', NEWS_AT),
      state('schedule', undefined, 'never'),
    ]);
    const grounding = buildGrounding(snap, NOW);
    expect(grounding?.items.map((i) => i.source)).toEqual(['news', 'news']);
    expect(grounding?.dataAsOf).toEqual({ news: NEWS_AT });
    expect(grounding?.unavailableSources).toEqual(['schedule']);
  });

  it('NEWS の状態が無い場合は SCHEDULE だけを返す', () => {
    const snap = snapshot(bothItems, [state('schedule', SCHEDULE_AT)]);
    const grounding = buildGrounding(snap, NOW);
    expect(grounding?.items.map((i) => i.id)).toEqual(['N1', 'N2']);
    expect(grounding?.items.map((i) => i.source)).toEqual(['schedule', 'schedule']);
    expect(grounding?.dataAsOf).toEqual({ schedule: SCHEDULE_AT });
    expect(grounding?.unavailableSources).toEqual(['news']);
  });

  it('自動取得が無効なら根拠なし', () => {
    const snap = snapshot(
      bothItems,
      [state('news', NEWS_AT), state('schedule', SCHEDULE_AT)],
      'disabled',
    );
    expect(buildGrounding(snap, NOW)).toBeUndefined();
  });

  it('両方とも未取得なら根拠なし', () => {
    expect(buildGrounding(snapshot(bothItems, []), NOW)).toBeUndefined();
    expect(buildGrounding(snapshot([], []), NOW)).toBeUndefined();
  });

  it('取得済みでも項目が 1 件も無ければ根拠なし', () => {
    const snap = snapshot([], [state('news', NEWS_AT), state('schedule', SCHEDULE_AT)]);
    expect(buildGrounding(snap, NOW)).toBeUndefined();
  });

  it('片方が取得済みで項目なしでも、もう片方の項目があれば返し、取得日時は両方記録する', () => {
    const snap = snapshot(
      [item('news', 1, '2026-05-08')],
      [state('news', NEWS_AT), state('schedule', SCHEDULE_AT)],
    );
    const grounding = buildGrounding(snap, NOW);
    expect(grounding?.items.map((i) => i.id)).toEqual(['N1']);
    expect(grounding?.dataAsOf).toEqual({ news: NEWS_AT, schedule: SCHEDULE_AT });
    expect(grounding?.unavailableSources).toEqual([]);
  });
});
