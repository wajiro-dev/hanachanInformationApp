// 根拠の項目と取得日時を組み立てる(副作用なし)。
// 項目の選別は、画面と同じ feed の buildViewModel を公開インターフェース経由で使う。
import { buildViewModel } from '../feed/index.js';
import type { FeedSnapshot } from '../feed/index.js';
import type { DataAsOf, GroundingItem, GroundingSourceKind } from './types.js';

export interface Grounding {
  readonly items: readonly GroundingItem[];
  readonly dataAsOf: DataAsOf;
  /** 無効・未取得・エラーで取得できなかった取得元。 */
  readonly unavailableSources: readonly GroundingSourceKind[];
}

const SOURCES: readonly GroundingSourceKind[] = ['news', 'schedule'];

/**
 * 取得できた取得元の項目だけで根拠を作る。どちらからも項目を得られないときは undefined。
 * 項目はタイトル・日付・カテゴリ・リンク先と、識別子・種別だけを明示的にコピーする。
 */
export function buildGrounding(snapshot: FeedSnapshot, now: Date): Grounding | undefined {
  const items: GroundingItem[] = [];
  const unavailableSources: GroundingSourceKind[] = [];
  let news: string | undefined;
  let schedule: string | undefined;

  for (const source of SOURCES) {
    const view = buildViewModel(snapshot, source, now);
    if (view.kind !== 'items' && view.kind !== 'empty') {
      unavailableSources.push(source);
      continue;
    }
    if (source === 'news') news = view.lastFetchedAt;
    else schedule = view.lastFetchedAt;
    if (view.kind === 'items') {
      for (const feedItem of view.items) {
        items.push({
          id: `N${items.length + 1}`,
          source,
          title: feedItem.title,
          date: feedItem.date,
          category: feedItem.category,
          url: feedItem.url,
        });
      }
    }
  }

  if (items.length === 0) return undefined;
  const dataAsOf: DataAsOf = {
    ...(news === undefined ? {} : { news }),
    ...(schedule === undefined ? {} : { schedule }),
  };
  return { items, dataAsOf, unavailableSources };
}
