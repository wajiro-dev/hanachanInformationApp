import type { CurrentUser } from '../../http/feature-module.js';
import type { FeedViewModel } from '../service.js';
import { renderFeedPage } from './feed-layout.js';
import { renderItemList } from './item-list.js';

const MONTH_NOTICE = '表示している予定は公式サイトの当月分のみです。翌月以降の予定は含みません';

export function renderSchedulePage(input: {
  readonly user: CurrentUser | undefined;
  readonly view: FeedViewModel;
}): string {
  return renderFeedPage({
    ...input,
    source: 'schedule',
    renderItems: renderItemList,
    notice: `<p class="notice">${MONTH_NOTICE}</p>`,
  });
}
