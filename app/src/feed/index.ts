import type { FeatureModule } from '../http/feature-module.js';
import { createFeedModule, type FeedModuleOptions } from './routes.js';

export type { FeedReader } from './reader.js';
export type { FeedItem, FeedSnapshot, SourceKind } from './types.js';
export { createFeedModule } from './routes.js';
export type { FeedModuleOptions } from './routes.js';

export interface Feed {
  readonly module: FeatureModule;
}

export function createFeed(options: FeedModuleOptions = {}): Feed {
  return { module: createFeedModule(options) };
}
