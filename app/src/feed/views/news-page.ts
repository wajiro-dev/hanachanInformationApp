import type { CurrentUser } from '../../http/feature-module.js';
import type { FeedViewModel } from '../service.js';
import { renderFeedPage } from './feed-layout.js';
import { renderItemList } from './item-list.js';

export function renderNewsPage(input: {
  readonly user: CurrentUser | undefined;
  readonly view: FeedViewModel;
}): string {
  return renderFeedPage({ ...input, source: 'news', renderItems: renderItemList });
}
