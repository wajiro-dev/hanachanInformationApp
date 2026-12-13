import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { FeedStack } from '../lib/feed-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { NotificationStack, assertSesRegionMatchesStack } from '../lib/notification-stack.js';
import { feedStackName, notificationStackName, stackName, type Stage } from '../lib/stage.js';

function build(
  stage: Stage,
  options: { sesFromEmail?: string; sesRegion?: string; env?: { region: string } } = {},
) {
  const app = new App();
  const foundation = new FoundationStack(app, 'Foundation', { stage, stackName: stackName(stage) });
  const feed = new FeedStack(app, 'Feed', {
    stage,
    stackName: feedStackName(stage),
    webRole: foundation.executionRole,
  });
  const notification = new NotificationStack(app, 'Notification', {
    stage,
    stackName: notificationStackName(stage),
    webRole: foundation.executionRole,
    feedTable: feed.table,
    siteDomainName: foundation.distribution.distributionDomainName,
    ...(options.sesFromEmail === undefined ? {} : { sesFromEmail: options.sesFromEmail }),
    ...(options.sesRegion === undefined ? {} : { sesRegion: options.sesRegion }),
    ...(options.env === undefined ? {} : { env: { account: '123456789012', ...options.env } }),
  });
  return { app, foundation, feed, notification };
}

const FROM = 'noreply@example.com';
const full = build('dev', { sesFromEmail: FROM });
const dev = Template.fromStack(full.notification);
const tableOnly = Template.fromStack(build('dev').notification);
const prod = Template.fromStack(build('prod', { sesFromEmail: FROM }).notification);

type Statement = {
  Action: string | string[];
  Resource: unknown;
  Effect: string;
  Condition?: Record<string, unknown>;
};
type Policy = {
  Properties: { Roles?: unknown[]; PolicyDocument: { Statement: Statement[] } };
};
const asArray = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);
const policies = (template: Template): Policy[] =>
  Object.values(template.findResources('AWS::IAM::Policy')) as Policy[];
const isWebPolicy = (p: Policy) =>
  JSON.stringify(p.Properties.Roles ?? []).includes('Fn::ImportValue');

describe('notification table', () => {
  it('has a TTL attribute and the sparse pending index', () => {
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'hanachan-dev-notification',
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: [
        Match.objectLike({
          IndexName: 'pending-index',
          KeySchema: [
            { AttributeName: 'pendingKey', KeyType: 'HASH' },
            { AttributeName: 'detectedAt', KeyType: 'RANGE' },
          ],
        }),
      ],
    });
  });

  it('destroys in dev and retains in prod', () => {
    dev.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Delete' });
    prod.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
  });
});

describe('detector schedule', () => {
  it('runs once a day at 07:00 JST (22:00 UTC) against the detector', () => {
    dev.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(0 22 * * ? *)',
      State: 'ENABLED',
      Targets: [Match.objectLike({ Arn: Match.anyValue() })],
    });
  });

  it('retries failed asynchronous invocations twice', () => {
    dev.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 2,
      MaximumEventAgeInSeconds: 7200,
    });
  });

  it('receives its configuration through environment variables', () => {
    dev.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'hanachan-dev-notification-detector',
      Runtime: 'nodejs24.x',
      Timeout: 300,
      Environment: {
        Variables: Match.objectLike({
          FEED_TABLE_NAME: Match.anyValue(),
          NOTIFICATION_TABLE_NAME: Match.anyValue(),
          SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
          SES_FROM_EMAIL: FROM,
          SES_CONFIGURATION_SET: Match.anyValue(),
          SITE_BASE_URL: Match.anyValue(),
          SEND_INTERVAL_MS: '1000',
        }),
      },
    });
  });
});

describe('SES configuration set and delivery events', () => {
  it('publishes bounce and complaint events to the default event bus', () => {
    dev.hasResourceProperties('AWS::SES::ConfigurationSet', {
      Name: 'hanachan-dev-notification',
    });
    dev.hasResourceProperties('AWS::SES::ConfigurationSetEventDestination', {
      EventDestination: Match.objectLike({
        Enabled: true,
        MatchingEventTypes: ['bounce', 'complaint'],
        EventBridgeDestination: Match.anyValue(),
      }),
    });
  });

  it('routes SES bounce and complaint events to the delivery events function', () => {
    dev.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['aws.ses'],
        'detail-type': ['Email Bounced', 'Email Complaint Received'],
      },
    });
    dev.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'hanachan-dev-notification-delivery-events',
    });
  });
});

describe('permissions', () => {
  it('lets the detector read the feed table only', () => {
    const ddbOnFeed = policies(dev)
      .filter((p) => !isWebPolicy(p))
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((s) => JSON.stringify(s.Resource).includes('Fn::ImportValue'));
    expect(ddbOnFeed.length).toBeGreaterThan(0);
    const actions = ddbOnFeed.flatMap((s) => asArray(s.Action));
    expect(actions).toEqual(expect.arrayContaining(['dynamodb:GetItem', 'dynamodb:Query']));
    for (const forbidden of ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem'])
      expect(actions).not.toContain(`dynamodb:${forbidden}`);
  });

  it('sends mail only from the configured address', () => {
    const ses = policies(dev)
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((s) => asArray(s.Action).some((a) => a.startsWith('ses:')));
    expect(ses).toHaveLength(1);
    expect(asArray(ses[0]!.Action)).toEqual(['ses:SendEmail']);
    expect(ses[0]!.Condition).toEqual({ StringEquals: { 'ses:FromAddress': FROM } });
    expect(JSON.stringify(ses[0]!.Resource)).not.toBe('"*"');
  });

  it('reads only notification/* parameters', () => {
    const ssm = policies(dev)
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((s) => asArray(s.Action).some((a) => a.startsWith('ssm:')));
    expect(ssm).toHaveLength(1);
    expect(asArray(ssm[0]!.Action)).toEqual(['ssm:GetParameter']);
    expect(JSON.stringify(ssm[0]!.Resource)).toContain(':parameter/hanachan/dev/notification/*');
  });

  it('lets the delivery events function update items only', () => {
    const all = policies(dev).filter((p) => !isWebPolicy(p));
    const events = all.find((p) => JSON.stringify(p).includes('DeliveryEvents'));
    const actions = events!.Properties.PolicyDocument.Statement.flatMap((s) => asArray(s.Action));
    expect(actions.filter((a) => a.startsWith('dynamodb:'))).toEqual(['dynamodb:UpdateItem']);
  });

  it('limits the web role to subscriber items with three actions', () => {
    const web = policies(dev).filter(isWebPolicy);
    expect(web).toHaveLength(1);
    const statements = web[0]!.Properties.PolicyDocument.Statement;
    expect(statements).toHaveLength(1);
    const [statement] = statements;
    expect(asArray(statement!.Action).sort()).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ]);
    expect(statement!.Condition).toEqual({
      'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['SUBSCRIBER'] },
    });
    expect(JSON.stringify(statement!.Resource)).not.toContain('index');
    expect(JSON.stringify(statement!.Resource)).not.toBe('"*"');
  });

  it('never grants a bare wildcard resource or action', () => {
    for (const p of policies(dev))
      for (const s of p.Properties.PolicyDocument.Statement) {
        expect(s.Resource).not.toBe('*');
        expect(asArray(s.Action).some((a) => a === '*' || a.endsWith(':*'))).toBe(false);
      }
  });
});

describe('without a sender address', () => {
  it('creates only the table and the web access policy', () => {
    expect(Object.keys(tableOnly.findResources('AWS::Lambda::Function'))).toHaveLength(0);
    expect(Object.keys(tableOnly.findResources('AWS::Events::Rule'))).toHaveLength(0);
    expect(Object.keys(tableOnly.findResources('AWS::SES::ConfigurationSet'))).toHaveLength(0);
    expect(Object.keys(tableOnly.findResources('AWS::DynamoDB::Table'))).toHaveLength(1);
    expect(policies(tableOnly).filter(isWebPolicy)).toHaveLength(1);
  });
});

describe('dependencies and region', () => {
  it('depends on foundation and feed, never the reverse', () => {
    const { foundation, feed, notification } = full;
    expect(notification.dependencies).toEqual(expect.arrayContaining([foundation, feed]));
    expect(foundation.dependencies).not.toContain(notification);
    expect(feed.dependencies).not.toContain(notification);
  });

  it('refuses to build the stack when sesRegion differs from the stack region', () => {
    const env = { region: 'ap-northeast-1' };
    expect(() => build('dev', { sesFromEmail: FROM, sesRegion: 'us-east-1', env })).toThrow(
      /sesRegion/,
    );
    expect(() =>
      build('dev', { sesFromEmail: FROM, sesRegion: 'ap-northeast-1', env }),
    ).not.toThrow();
  });

  it('fails with a clear message when the SES region differs from the stack region', () => {
    expect(() => assertSesRegionMatchesStack('us-east-1', 'ap-northeast-1')).toThrow(/sesRegion/);
    expect(() => assertSesRegionMatchesStack('ap-northeast-1', 'ap-northeast-1')).not.toThrow();
    expect(() => assertSesRegionMatchesStack(undefined, 'ap-northeast-1')).not.toThrow();
  });
});
