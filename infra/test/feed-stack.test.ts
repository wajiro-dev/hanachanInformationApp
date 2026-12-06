import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { FeedStack, parseFeedIntervalHours } from '../lib/feed-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { feedStackName, stackName, type Stage } from '../lib/stage.js';

function build(stage: Stage, feedIntervalHours?: number) {
  const app = new App();
  const foundation = new FoundationStack(app, 'Foundation', { stage, stackName: stackName(stage) });
  const feed = new FeedStack(app, 'Test', {
    stage,
    stackName: feedStackName(stage),
    webRole: foundation.executionRole,
    ...(feedIntervalHours === undefined ? {} : { feedIntervalHours }),
  });
  return { foundation, feed };
}

function synth(stage: Stage, feedIntervalHours?: number): Template {
  return Template.fromStack(build(stage, feedIntervalHours).feed);
}

const dev = synth('dev');
const prod = synth('prod');

type Statement = { Action: string | string[]; Resource: unknown; Effect: string };

function statements(template: Template): Statement[] {
  const policies = template.findResources('AWS::IAM::Policy');
  return Object.values(policies).flatMap(
    (p) =>
      (p as { Properties: { PolicyDocument: { Statement: Statement[] } } }).Properties
        .PolicyDocument.Statement,
  );
}

const asArray = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);

describe('feed table', () => {
  it('is an on-demand table keyed by pk/sk with a TTL attribute', () => {
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'hanachan-dev-feed',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'sk', AttributeType: 'S' },
      ],
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
  });

  it('destroys in dev and retains in prod', () => {
    dev.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Delete' });
    prod.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
  });
});

describe('collector function', () => {
  it('runs on Node.js 24 with 256MB and a 60 second timeout', () => {
    dev.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'hanachan-dev-feed-collector',
      Runtime: 'nodejs24.x',
      MemorySize: 256,
      Timeout: 60,
    });
  });

  it('receives table name, secrets prefix and interval as environment', () => {
    dev.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          FEED_TABLE_NAME: Match.anyValue(),
          SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
          FEED_INTERVAL_HOURS: '6',
        }),
      },
    });
  });

  it('keeps logs for one month', () => {
    dev.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/hanachan-dev-feed-collector',
      RetentionInDays: 30,
    });
  });
});

describe('schedule', () => {
  it('defaults to every 6 hours and targets the collector', () => {
    dev.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(6 hours)',
      State: 'ENABLED',
    });
    expect(Object.keys(dev.findResources('AWS::Events::Rule'))).toHaveLength(1);
  });

  it('uses the configured interval', () => {
    synth('dev', 12).hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(12 hours)',
    });
    synth('dev', 12).hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ FEED_INTERVAL_HOURS: '12' }) },
    });
  });

  it('accepts 6 and 24 and rejects values outside 6..24 or non-integers', () => {
    expect(parseFeedIntervalHours(undefined)).toBe(6);
    expect(parseFeedIntervalHours('')).toBe(6);
    expect(parseFeedIntervalHours('6')).toBe(6);
    expect(parseFeedIntervalHours(24)).toBe(24);
    expect(() => parseFeedIntervalHours(5)).toThrow(/feedIntervalHours/);
    expect(() => parseFeedIntervalHours('25')).toThrow(/feedIntervalHours/);
    expect(() => parseFeedIntervalHours(7.5)).toThrow(/feedIntervalHours/);
    expect(() => parseFeedIntervalHours('abc')).toThrow(/feedIntervalHours/);
    expect(() => parseFeedIntervalHours('6.5')).toThrow(/feedIntervalHours/);
  });

  it('refuses to synthesize a stack with an out-of-range interval', () => {
    expect(() => synth('dev', 5)).toThrow(/feedIntervalHours/);
    expect(() => synth('dev', 25)).toThrow(/feedIntervalHours/);
    expect(() => synth('dev', 6.5)).toThrow(/feedIntervalHours/);
  });
});

describe('collector permissions', () => {
  const all = statements(dev);

  it('reads only feed/* parameters under the stage prefix', () => {
    const ssm = all.filter((s) => asArray(s.Action).some((a) => a.startsWith('ssm:')));
    expect(ssm).toHaveLength(1);
    expect(asArray(ssm[0]!.Action)).toEqual(['ssm:GetParameter']);
    const json = JSON.stringify(ssm[0]!.Resource);
    expect(json).toContain(':parameter/hanachan/dev/feed/*');
    expect(json).not.toMatch(/parameter\/\*|parameter\/hanachan\/dev\/\*/);
  });

  it('limits DynamoDB actions to item read/write on the feed table', () => {
    const ddb = all.filter((s) => asArray(s.Action).some((a) => a.startsWith('dynamodb:')));
    expect(ddb.length).toBeGreaterThan(0);
    const actions = ddb.flatMap((s) => asArray(s.Action));
    expect(actions).toEqual(
      expect.arrayContaining(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query']),
    );
    const forbidden =
      /^dynamodb:(\*|Delete(Table|Backup)|Create|Update(Table|TimeToLive)|Tag|Untag)/;
    expect(actions.filter((a) => forbidden.test(a))).toEqual([]);
    for (const s of ddb) {
      expect(JSON.stringify(s.Resource)).not.toContain('"*"');
    }
  });

  it('grants nothing else and never uses a bare wildcard resource', () => {
    for (const s of all) {
      expect(s.Resource).not.toBe('*');
      expect(asArray(s.Action).every((a) => /^(ssm|dynamodb|logs|xray):/.test(a))).toBe(true);
    }
  });
});

describe('stack naming', () => {
  it('derives a per-stage stack name', () => {
    expect(feedStackName('dev')).toBe('HanachanFeed-dev');
    expect(feedStackName('prod')).toBe('HanachanFeed-prod');
  });

  it('exposes the table for other stacks', () => {
    expect(build('dev').feed.table.tableName).toBeDefined();
  });
});

describe('web role read-only access to the feed table', () => {
  const READ = new Set([
    'dynamodb:BatchGetItem',
    'dynamodb:ConditionCheckItem',
    'dynamodb:DescribeTable',
    'dynamodb:GetItem',
    'dynamodb:GetRecords',
    'dynamodb:GetShardIterator',
    'dynamodb:Query',
    'dynamodb:Scan',
  ]);
  const WRITE = [
    'dynamodb:PutItem',
    'dynamodb:UpdateItem',
    'dynamodb:DeleteItem',
    'dynamodb:BatchWriteItem',
  ];

  type Policy = {
    Properties: { Roles?: unknown[]; PolicyDocument: { Statement: Statement[] } };
  };
  const policies = Object.values(dev.findResources('AWS::IAM::Policy')) as Policy[];
  const webPolicies = policies.filter((p) =>
    JSON.stringify(p.Properties.Roles ?? []).includes('Fn::ImportValue'),
  );

  it('attaches a policy for the foundation role to the feed stack', () => {
    expect(webPolicies).toHaveLength(1);
  });

  it('allows only read actions on the feed table', () => {
    const actions = webPolicies[0]!.Properties.PolicyDocument.Statement.flatMap((s) =>
      asArray(s.Action),
    );
    expect(actions.length).toBeGreaterThan(0);
    expect(actions).toEqual(expect.arrayContaining(['dynamodb:GetItem', 'dynamodb:Query']));
    for (const a of actions) expect(READ.has(a)).toBe(true);
    for (const w of WRITE) expect(actions).not.toContain(w);
  });

  it('scopes the resources to the feed table and its indexes', () => {
    for (const s of webPolicies[0]!.Properties.PolicyDocument.Statement) {
      expect(s.Effect).toBe('Allow');
      expect(JSON.stringify(s.Resource)).not.toBe('"*"');
    }
  });

  it('keeps the dependency one way: feed depends on foundation, not the reverse', () => {
    const { foundation, feed } = build('dev');
    Template.fromStack(feed);
    expect(feed.dependencies).toContain(foundation);
    expect(foundation.dependencies).not.toContain(feed);
    expect(() => Template.fromStack(foundation)).not.toThrow();
  });
});
