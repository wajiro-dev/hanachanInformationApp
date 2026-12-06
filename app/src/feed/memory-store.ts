import { RETENTION_DAYS } from './policy.js';
import { todayJst } from './jst.js';
import type { FeedReader, FeedWriter } from './reader.js';
import type {
  AutoFetchMode,
  FeedItem,
  FeedSnapshot,
  ParsedItem,
  SourceKind,
  SourceState,
} from './types.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SOURCES: readonly SourceKind[] = ['news', 'schedule'];

interface StoredItem {
  readonly item: FeedItem;
  readonly expiresAt: number;
}

function neverState(source: SourceKind): SourceState {
  return {
    source,
    status: 'never',
    lastAttemptAt: undefined,
    lastSuccessAt: undefined,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

/** ローカル確認用: 取得状態が未記録の間は、読み取り時刻に取得成功した状態として見せる。 */
function exampleState(source: SourceKind, now: Date): SourceState {
  const at = now.toISOString();
  return {
    source,
    status: 'ok',
    lastAttemptAt: at,
    lastSuccessAt: at,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

/** ローカル確認用の架空の例示項目。実在の情報ではない。 */
function exampleItems(now: Date): readonly FeedItem[] {
  const at = now.toISOString();
  return [
    {
      url: 'https://equal-love.jp/news/detail/900001',
      title: '【架空の例】ニュースのタイトルがここに入ります',
      date: todayJst(now),
      category: 'NEWS',
      source: 'news',
      firstSeenAt: at,
      lastSeenAt: at,
    },
    {
      url: 'https://equal-love.jp/schedule/detail/900002',
      title: '【架空の例】今日の予定のタイトルがここに入ります',
      date: todayJst(now),
      category: 'LIVE',
      source: 'schedule',
      firstSeenAt: at,
      lastSeenAt: at,
    },
  ];
}

export function createMemoryFeedStore(): FeedReader & FeedWriter {
  const items = new Map<string, StoredItem>();
  const sources = new Map<SourceKind, SourceState>();
  let mode: AutoFetchMode = 'enabled';

  const currentSources = (): readonly SourceState[] =>
    SOURCES.map((source) => sources.get(source) ?? neverState(source));

  return {
    readSnapshot(now: Date): Promise<FeedSnapshot> {
      const stored = [...items.values()]
        .filter((entry) => entry.expiresAt > now.getTime())
        .map((entry) => entry.item);
      const urls = new Set(stored.map((item) => item.url));
      const examples = exampleItems(now).filter((item) => !urls.has(item.url));
      return Promise.resolve({
        mode,
        items: [...examples, ...stored],
        sources: SOURCES.map((source) => sources.get(source) ?? exampleState(source, now)),
      });
    },
    readSources: () => Promise.resolve(currentSources()),
    putGate(next: AutoFetchMode): Promise<void> {
      mode = next;
      return Promise.resolve();
    },
    upsertItems(source: SourceKind, parsed: readonly ParsedItem[], seenAt: Date): Promise<void> {
      const seen = seenAt.toISOString();
      for (const entry of parsed) {
        const previous = items.get(entry.url);
        items.set(entry.url, {
          item: {
            url: entry.url,
            title: entry.title,
            date: entry.date,
            category: entry.category,
            source,
            firstSeenAt: previous?.item.firstSeenAt ?? seen,
            lastSeenAt: seen,
          },
          expiresAt: seenAt.getTime() + RETENTION_DAYS * DAY_MS,
        });
      }
      return Promise.resolve();
    },
    putSourceState(state: SourceState): Promise<void> {
      sources.set(state.source, state);
      return Promise.resolve();
    },
  };
}
