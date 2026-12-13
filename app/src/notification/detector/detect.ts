import {
  isOfficialDetailUrl,
  todayJst,
  type FeedItem,
  type FeedReader,
  type FeedSnapshot,
  type SourceState,
} from '../../feed/index.js';
import { STALE_AFTER_MS, eventIdFor } from '../policy.js';
import type { NotificationStore } from '../store.js';
import type { EventState, NotificationEvent, NotificationSource } from '../types.js';

export interface DetectResult {
  readonly baselined: readonly 'news'[];
  readonly newEvents: readonly NotificationEvent[];
}

export type DetectStore = Pick<
  NotificationStore,
  'putEventIfAbsent' | 'isBaselined' | 'putBaseline'
>;

function toEvent(item: FeedItem, state: EventState, now: Date): NotificationEvent {
  return {
    eventId: eventIdFor(item.source, item.url, item.date),
    url: item.url,
    title: item.title,
    date: item.date,
    category: item.category,
    source: item.source,
    firstSeenAt: item.firstSeenAt,
    detectedAt: now.toISOString(),
    state,
  };
}

const hasSucceeded = (sources: readonly SourceState[], kind: NotificationSource): boolean =>
  sources.find((state) => state.source === kind)?.lastSuccessAt !== undefined;

export async function detectNewEvents(
  snapshot: FeedSnapshot,
  store: DetectStore,
  now: Date,
): Promise<DetectResult> {
  if (snapshot.mode !== 'enabled') return { baselined: [], newEvents: [] };
  const baselined: 'news'[] = [];
  const newEvents: NotificationEvent[] = [];

  if (hasSucceeded(snapshot.sources, 'news')) {
    const items = snapshot.items.filter(
      (item) => item.source === 'news' && isOfficialDetailUrl(item.url, 'news'),
    );
    if (!(await store.isBaselined('news'))) {
      for (const item of items) await store.putEventIfAbsent(toEvent(item, 'baselined', now));
      await store.putBaseline('news', now);
      baselined.push('news');
    } else {
      for (const item of items) {
        const stale = now.getTime() - new Date(item.firstSeenAt).getTime() > STALE_AFTER_MS;
        const event = toEvent(item, stale ? 'expired' : 'pending', now);
        if ((await store.putEventIfAbsent(event)) && !stale) newEvents.push(event);
      }
    }
  }

  if (hasSucceeded(snapshot.sources, 'schedule')) {
    const today = todayJst(now);
    for (const item of snapshot.items) {
      if (
        item.source !== 'schedule' ||
        item.date !== today ||
        !isOfficialDetailUrl(item.url, 'schedule')
      )
        continue;
      const event = toEvent(item, 'pending', now);
      if (await store.putEventIfAbsent(event)) newEvents.push(event);
    }
  }

  return { baselined, newEvents };
}

/** 取得結果の読み取りに失敗したら例外を投げ、何も記録しない。 */
export async function detectFromReader(
  reader: FeedReader,
  store: DetectStore,
  now: Date,
): Promise<DetectResult> {
  const snapshot = await reader.readSnapshot(now);
  return detectNewEvents(snapshot, store, now);
}
