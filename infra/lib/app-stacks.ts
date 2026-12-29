import type { App, Environment } from 'aws-cdk-lib';
import { AuthStack } from './auth-stack.js';
import { ChatStack, parseChatModelId } from './chat-stack.js';
import { parseDomainConfig } from './domain-config.js';
import { CERTIFICATE_REGION, DomainCertStack } from './domain-cert-stack.js';
import { DomainStack } from './domain-stack.js';
import { FeedStack, parseFeedIntervalHours } from './feed-stack.js';
import { FoundationStack } from './foundation-stack.js';
import { NotificationStack, assertSesRegionMatchesStack } from './notification-stack.js';
import {
  authStackName,
  chatStackName,
  domainCertStackName,
  domainStackName,
  feedStackName,
  notificationStackName,
  parseStage,
  stackName,
} from './stage.js';

export interface CreateStacksOptions {
  /** デプロイ先のアカウント(CDK_DEFAULT_ACCOUNT)。独自ドメインの指定時は必須。 */
  readonly deployAccount?: string | undefined;
  /** デプロイ先のリージョン(CDK_DEFAULT_REGION)。独自ドメインの指定時は必須。 */
  readonly deployRegion?: string | undefined;
}

export function createStacks(app: App, { deployAccount, deployRegion }: CreateStacksOptions = {}) {
  const stage = parseStage(app.node.tryGetContext('stage'));

  const optionalContext = (name: string): string | undefined => {
    const value: unknown = app.node.tryGetContext(name);
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };

  const domain = parseDomainConfig(stage, {
    domainName: app.node.tryGetContext('domainName'),
    hostedZoneId: app.node.tryGetContext('hostedZoneId'),
    domainSender: app.node.tryGetContext('domainSender'),
    dmarcReportEmail: app.node.tryGetContext('dmarcReportEmail'),
  });

  // 独自ドメインを使うときだけ、全スタックのリージョンを具体化する(us-east-1 の証明書を参照するため)
  let env: Environment | undefined;
  let certificateEnv: Environment | undefined;
  if (domain !== undefined) {
    if (deployAccount === undefined || deployRegion === undefined) {
      throw new Error(
        'CDK_DEFAULT_ACCOUNT and CDK_DEFAULT_REGION are required when "domainName" is set (configure AWS credentials and a default region)',
      );
    }
    env = { account: deployAccount, region: deployRegion };
    certificateEnv = { account: deployAccount, region: CERTIFICATE_REGION };
  }
  const envProps = env === undefined ? {} : { env };

  const useDomainSender = domain?.useDomainSender === true;
  const sesFromEmail = useDomainSender ? domain.senderAddress : optionalContext('sesFromEmail');
  const sesVerifiedDomain = useDomainSender ? domain.hostName : undefined;
  const sesRegion = optionalContext('sesRegion');
  // バウンス・苦情のイベントは送信用のリージョンのバスにだけ届くため、他のリージョンは扱わない
  if (deployRegion !== undefined) assertSesRegionMatchesStack(sesRegion, deployRegion);

  const certificateStack =
    domain === undefined || certificateEnv === undefined
      ? undefined
      : new DomainCertStack(app, 'DomainCert', {
          stage,
          stackName: domainCertStackName(stage),
          domain,
          env: certificateEnv,
        });

  const foundation = new FoundationStack(app, 'Foundation', {
    stage,
    stackName: stackName(stage),
    ...envProps,
    ...(domain === undefined || certificateStack === undefined
      ? {}
      : { customDomain: { hostName: domain.hostName, certificate: certificateStack.certificate } }),
  });

  const domainStack =
    domain === undefined
      ? undefined
      : new DomainStack(app, 'Domain', {
          stage,
          stackName: domainStackName(stage),
          ...envProps,
          domain,
          distribution: foundation.distribution,
        });

  const siteDomainName = domain?.hostName ?? foundation.distribution.distributionDomainName;

  const auth = new AuthStack(app, 'Auth', {
    stage,
    stackName: authStackName(stage),
    ...envProps,
    siteDomainName,
    googleClientId: optionalContext('googleClientId'),
    ...(sesFromEmail === undefined ? {} : { sesFromEmail }),
    ...(sesRegion === undefined ? {} : { sesRegion }),
    ...(sesVerifiedDomain === undefined ? {} : { sesVerifiedDomain }),
  });

  const feed = new FeedStack(app, 'Feed', {
    stage,
    stackName: feedStackName(stage),
    ...envProps,
    webRole: foundation.executionRole,
    feedIntervalHours: parseFeedIntervalHours(app.node.tryGetContext('feedIntervalHours')),
  });

  const notification = new NotificationStack(app, 'Notification', {
    stage,
    stackName: notificationStackName(stage),
    ...envProps,
    webRole: foundation.executionRole,
    feedTable: feed.table,
    siteDomainName,
    ...(sesFromEmail === undefined ? {} : { sesFromEmail }),
    ...(sesRegion === undefined ? {} : { sesRegion }),
  });

  // チャットは基盤のロールにだけ依存する(Chat -> Foundation の一方向。他のスタックは Chat を参照しない)
  const chat = new ChatStack(app, 'Chat', {
    stage,
    stackName: chatStackName(stage),
    ...envProps,
    webRole: foundation.executionRole,
    modelId: parseChatModelId(app.node.tryGetContext('chatModelId')),
  });

  // 送信元を切り替えるときは、ドメイン ID が先に作られるようにする(逆向きの依存は作らない)
  if (useDomainSender && domainStack !== undefined) {
    auth.addDependency(domainStack);
    notification.addDependency(domainStack);
  }

  return {
    stage,
    domain,
    certificateStack,
    foundation,
    domainStack,
    auth,
    feed,
    notification,
    chat,
  };
}
