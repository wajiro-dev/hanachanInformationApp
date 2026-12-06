import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, secretsPrefix, type Stage } from './stage.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const MIN_FEED_INTERVAL_HOURS = 6;
export const MAX_FEED_INTERVAL_HOURS = 24;

/** コンテキスト値(文字列または数値)を 6〜24 の整数として検証する。未指定は 6。 */
export function parseFeedIntervalHours(value: unknown): number {
  if (value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return MIN_FEED_INTERVAL_HOURS;
  }
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < MIN_FEED_INTERVAL_HOURS ||
    n > MAX_FEED_INTERVAL_HOURS
  ) {
    throw new Error(
      `Context "feedIntervalHours" must be an integer between ${MIN_FEED_INTERVAL_HOURS} and ${MAX_FEED_INTERVAL_HOURS} (got ${String(value)})`,
    );
  }
  return n;
}

export interface FeedStackProps extends StackProps {
  readonly stage: Stage;
  readonly feedIntervalHours?: number;
  /** Web アプリの実行ロール(基盤スタック)。フィードのテーブルの読み取りのみを付与する。 */
  readonly webRole: iam.IRole;
}

export class FeedStack extends Stack {
  readonly table: dynamodb.Table;
  readonly collector: nodejs.NodejsFunction;

  constructor(scope: Construct, id: string, props: FeedStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { stage } = props;
    const intervalHours = parseFeedIntervalHours(props.feedIntervalHours);

    this.table = new dynamodb.Table(this, 'Table', {
      tableName: resourceName(stage, 'feed'),
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: removalPolicy(stage),
    });

    // 基盤ロールを ARN で取り込み、ポリシーを Feed スタック側に置く(依存は Feed -> Foundation のみ)
    const webRole = iam.Role.fromRoleArn(this, 'WebRole', props.webRole.roleArn, {
      mutable: true,
    });
    this.table.grantReadData(webRole);

    const functionName = resourceName(stage, 'feed-collector');
    this.collector = new nodejs.NodejsFunction(this, 'Collector', {
      functionName,
      entry: path.join(repoRoot, 'app/src/feed/collector/handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 256,
      timeout: Duration.seconds(60),
      environment: {
        FEED_TABLE_NAME: this.table.tableName,
        SECRETS_PARAMETER_PREFIX: secretsPrefix(stage),
        FEED_INTERVAL_HOURS: String(intervalHours),
      },
      logGroup: new logs.LogGroup(this, 'CollectorLogGroup', {
        logGroupName: `/aws/lambda/${functionName}`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: removalPolicy(stage),
      }),
    });
    this.table.grantReadWriteData(this.collector);
    this.collector.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${secretsPrefix(stage)}feed/*`,
        ],
      }),
    );

    new events.Rule(this, 'Schedule', {
      ruleName: resourceName(stage, 'feed-collect'),
      schedule: events.Schedule.rate(Duration.hours(intervalHours)),
      targets: [new targets.LambdaFunction(this.collector)],
    });
  }
}
