import type { Logger } from 'pino';
import { todayJst } from './jst.js';
import { MAX_DISPLAY_ITEMS } from './policy.js';
import type { FeedReader } from './reader.js';
import type { FeedItem, FeedSnapshot, SourceKind } from './types.js';

export type FeedViewModel =
  | {
      readonly kind: 'items';
      readonly items: readonly FeedItem[];
      readonly lastFetchedAt: string;
      readonly lastFetchFailed: boolean;
    }
  | { readonly kind: 'empty'; readonly lastFetchedAt: string; readonly lastFetchFailed: boolean }
  | { readonly kind: 'no_data' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'error' };

export type FeedViewLogger = Pick<Logger, 'error'>;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function selectItems(
  items: readonly FeedItem[],
  source: SourceKind,
  now: Date,
): readonly FeedItem[] {
  const own = items.filter((item) => item.source === source);
  if (source === 'news') {
    return [...own]
      .sort((a, b) => compare(b.date, a.date) || compare(b.firstSeenAt, a.firstSeenAt))
      .slice(0, MAX_DISPLAY_ITEMS);
  }
  const today = todayJst(now);
  return own
    .filter((item) => item.date >= today)
    .sort((a, b) => compare(a.date, b.date) || compare(a.url, b.url))
    .slice(0, MAX_DISPLAY_ITEMS);
}

export function buildViewModel(
  snapshot: FeedSnapshot,
  source: SourceKind,
  now: Date,
): FeedViewModel {
  if (snapshot.mode !== 'enabled') return { kind: 'disabled' };
  const state = snapshot.sources.find((s) => s.source === source);
  const lastFetchedAt = state?.lastSuccessAt;
  if (state === undefined || lastFetchedAt === undefined) return { kind: 'no_data' };
  const lastFetchFailed = state.status === 'failed' || state.status === 'parse_error';
  const items = selectItems(snapshot.items, source, now);
  if (items.length === 0) return { kind: 'empty', lastFetchedAt, lastFetchFailed };
  return { kind: 'items', items, lastFetchedAt, lastFetchFailed };
}

export async function loadFeedView(
  reader: FeedReader,
  source: SourceKind,
  now: Date,
  logger?: FeedViewLogger,
): Promise<FeedViewModel> {
  try {
    return buildViewModel(await reader.readSnapshot(now), source, now);
  } catch (err) {
    logger?.error({ err, source }, 'feed.read.failed');
    return { kind: 'error' };
  }
}
