import { App } from 'aws-cdk-lib';
import { AuthStack } from '../lib/auth-stack.js';
import { FeedStack, parseFeedIntervalHours } from '../lib/feed-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { authStackName, feedStackName, parseStage, stackName } from '../lib/stage.js';

const app = new App();
const stage = parseStage(app.node.tryGetContext('stage'));

const optionalContext = (name: string): string | undefined => {
  const value: unknown = app.node.tryGetContext(name);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

const foundation = new FoundationStack(app, 'Foundation', { stage, stackName: stackName(stage) });

const sesFromEmail = optionalContext('sesFromEmail');
const sesRegion = optionalContext('sesRegion');
new AuthStack(app, 'Auth', {
  stage,
  stackName: authStackName(stage),
  siteDomainName: foundation.distribution.distributionDomainName,
  googleClientId: optionalContext('googleClientId'),
  ...(sesFromEmail === undefined ? {} : { sesFromEmail }),
  ...(sesRegion === undefined ? {} : { sesRegion }),
});

new FeedStack(app, 'Feed', {
  stage,
  stackName: feedStackName(stage),
  webRole: foundation.executionRole,
  feedIntervalHours: parseFeedIntervalHours(app.node.tryGetContext('feedIntervalHours')),
});
