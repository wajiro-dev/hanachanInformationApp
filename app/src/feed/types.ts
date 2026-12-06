export type SourceKind = 'news' | 'schedule';
export type AutoFetchMode = 'enabled' | 'disabled';
export type FetchStatus = 'ok' | 'failed' | 'parse_error' | 'robots_blocked' | 'never';

export interface FeedItem {
  readonly url: string;
  readonly title: string;
  readonly date: string;
  readonly category: string;
  readonly source: SourceKind;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
}

export interface SourceState {
  readonly source: SourceKind;
  readonly status: FetchStatus;
  readonly lastAttemptAt: string | undefined;
  readonly lastSuccessAt: string | undefined;
  readonly consecutiveFailures: number;
  readonly nextAttemptAt: string | undefined;
}

export interface FeedSnapshot {
  readonly mode: AutoFetchMode | undefined;
  readonly items: readonly FeedItem[];
  readonly sources: readonly SourceState[];
}

export interface ParsedItem {
  readonly url: string;
  readonly title: string;
  readonly date: string;
  readonly category: string;
}
