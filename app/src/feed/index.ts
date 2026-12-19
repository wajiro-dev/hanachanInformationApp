import type { FeatureModule } from '../http/feature-module.js';
import { createDynamoDocumentClient, createDynamoFeedStore } from './dynamo-store.js';
import type { FeedReader } from './reader.js';
import { createFeedModule, type FeedModuleOptions } from './routes.js';

export type { FeedReader } from './reader.js';
export type { FeedItem, FeedSnapshot, SourceKind, SourceState } from './types.js';
export { isOfficialDetailUrl } from './policy.js';
export { todayJst, formatJstDateTime } from './jst.js';
export { buildViewModel } from './service.js';
export type { FeedViewModel } from './service.js';

export function createFeedReader(region: string, tableName: string): FeedReader {
  return createDynamoFeedStore(createDynamoDocumentClient(region), tableName).reader;
}
export { createFeedModule } from './routes.js';
export type { FeedModuleOptions } from './routes.js';

export interface Feed {
  readonly module: FeatureModule;
}

export function createFeed(options: FeedModuleOptions = {}): Feed {
  return { module: createFeedModule(options) };
}
