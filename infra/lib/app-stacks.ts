import type { App } from 'aws-cdk-lib';
import { AuthStack } from './auth-stack.js';
import { FeedStack, parseFeedIntervalHours } from './feed-stack.js';
import { FoundationStack } from './foundation-stack.js';
import { NotificationStack, assertSesRegionMatchesStack } from './notification-stack.js';
import {
  authStackName,
  feedStackName,
  notificationStackName,
  parseStage,
  stackName,
} from './stage.js';

export interface CreateStacksOptions {
  /** デプロイ先のリージョン(CDK_DEFAULT_REGION)。環境非依存の合成では undefined。 */
  readonly deployRegion?: string | undefined;
}

export function createStacks(app: App, { deployRegion }: CreateStacksOptions = {}) {
  const stage = parseStage(app.node.tryGetContext('stage'));

  const optionalContext = (name: string): string | undefined => {
    const value: unknown = app.node.tryGetContext(name);
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };

  const sesFromEmail = optionalContext('sesFromEmail');
  const sesRegion = optionalContext('sesRegion');
  // バウンス・苦情のイベントは送信用のリージョンのバスにだけ届くため、他のリージョンは扱わない
  if (deployRegion !== undefined) assertSesRegionMatchesStack(sesRegion, deployRegion);

  const foundation = new FoundationStack(app, 'Foundation', {
    stage,
    stackName: stackName(stage),
  });

  const auth = new AuthStack(app, 'Auth', {
    stage,
    stackName: authStackName(stage),
    siteDomainName: foundation.distribution.distributionDomainName,
    googleClientId: optionalContext('googleClientId'),
    ...(sesFromEmail === undefined ? {} : { sesFromEmail }),
    ...(sesRegion === undefined ? {} : { sesRegion }),
  });

  const feed = new FeedStack(app, 'Feed', {
    stage,
    stackName: feedStackName(stage),
    webRole: foundation.executionRole,
    feedIntervalHours: parseFeedIntervalHours(app.node.tryGetContext('feedIntervalHours')),
  });

  const notification = new NotificationStack(app, 'Notification', {
    stage,
    stackName: notificationStackName(stage),
    webRole: foundation.executionRole,
    feedTable: feed.table,
    siteDomainName: foundation.distribution.distributionDomainName,
    ...(sesFromEmail === undefined ? {} : { sesFromEmail }),
    ...(sesRegion === undefined ? {} : { sesRegion }),
  });

  return { stage, foundation, auth, feed, notification };
}
