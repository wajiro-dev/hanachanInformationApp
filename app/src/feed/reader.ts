import type { ServiceDefinition } from '../services/registry.js';
import { createMemoryFeedStore } from './memory-store.js';
import type { AutoFetchMode, FeedSnapshot, ParsedItem, SourceKind, SourceState } from './types.js';

export interface FeedReader {
  readSnapshot(now: Date): Promise<FeedSnapshot>;
}

export interface FeedWriter {
  readSources(): Promise<readonly SourceState[]>;
  putGate(mode: AutoFetchMode, checkedAt: Date): Promise<void>;
  upsertItems(source: SourceKind, items: readonly ParsedItem[], seenAt: Date): Promise<void>;
  putSourceState(state: SourceState): Promise<void>;
}

export const feedStoreDefinition: ServiceDefinition<FeedReader> = {
  name: 'feed',
  createLocal: () => createMemoryFeedStore(),
  // DynamoDB 実装はタスク 2.2 で差し替える
  createAws: () => {
    throw new Error('DynamoDB feed store is not implemented until task 2.2');
  },
};
