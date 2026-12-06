import type { Context } from 'hono';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import type { FeedViewLogger } from './service.js';
import { feedStoreDefinition } from './reader.js';
import { loadFeedView } from './service.js';
import type { SourceKind } from './types.js';
import { renderNewsPage } from './views/news-page.js';
import { renderSchedulePage } from './views/schedule-page.js';

export interface FeedModuleOptions {
  readonly logger?: FeedViewLogger;
}

export function createFeedModule({ logger }: FeedModuleOptions = {}): FeatureModule {
  return {
    name: 'feed',
    register(app, services) {
      const reader = services.resolve(feedStoreDefinition);
      const page =
        (source: SourceKind, render: typeof renderNewsPage) => async (c: Context<AppEnv>) => {
          const view = await loadFeedView(reader, source, new Date(), logger);
          return c.html(render({ user: c.get('user'), view }));
        };
      app.get('/', (c) => c.redirect('/news', 302));
      app.get('/news', page('news', renderNewsPage));
      app.get('/schedule', page('schedule', renderSchedulePage));
    },
  };
}
