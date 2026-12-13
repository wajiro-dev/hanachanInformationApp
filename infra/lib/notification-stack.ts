import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, Stack, Token, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ses from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, secretsPrefix, type Stage } from './stage.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const SEND_INTERVAL_MS = 1000;
/** 日本時間の毎朝 7 時 = UTC の 22 時(前日)。実行時刻は固定で、コンテキストでは変えない。 */
export const DETECTOR_SCHEDULE = { minute: '0', hour: '22' } as const;

export interface NotificationStackProps extends StackProps {
  readonly stage: Stage;
  /** Web アプリの実行ロール(基盤スタック)。購読情報の取得・作成・更新だけを付与する。 */
  readonly webRole: iam.IRole;
  /** feed のテーブル(読み取りのみ)。 */
  readonly feedTable: dynamodb.Table;
  /** 基盤の CloudFront のドメイン(配信停止リンクの URL に使う)。 */
  readonly siteDomainName: string;
  /** 送信元アドレス。未指定のときは、定期ジョブを作らず、テーブルだけを作る。 */
  readonly sesFromEmail?: string;
  /** 送信用のリージョンの指定。スタックのリージョンと異なる場合は失敗する。 */
  readonly sesRegion?: string;
}

/** バウンス・苦情のイベントは、設定セットと同じリージョンのバスにしか届かない。 */
export function assertSesRegionMatchesStack(
  sesRegion: string | undefined,
  stackRegion: string,
): void {
  if (sesRegion === undefined || Token.isUnresolved(stackRegion) || sesRegion === stackRegion)
    return;
  throw new Error(
    `Context "sesRegion" (${sesRegion}) must match the stack region (${stackRegion}): SES bounce and complaint events are delivered to the event bus of the sending region, so the notification stack supports only the same region.`,
  );
}

export class NotificationStack extends Stack {
  readonly table: dynamodb.Table;
  readonly detector: nodejs.NodejsFunction | undefined;
  readonly deliveryEvents: nodejs.NodejsFunction | undefined;

  constructor(scope: Construct, id: string, props: NotificationStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { stage, sesFromEmail } = props;
    assertSesRegionMatchesStack(props.sesRegion, this.region);

    this.table = new dynamodb.Table(this, 'Table', {
      tableName: resourceName(stage, 'notification'),
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: removalPolicy(stage),
    });
    this.table.addGlobalSecondaryIndex({
      indexName: 'pending-index',
      partitionKey: { name: 'pendingKey', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'detectedAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // 基盤ロールを ARN で取り込み、ポリシーを本スタック側に置く(依存は Notification -> Foundation のみ)。
    // パーティションキーを購読情報に限り、検知記録と配信記録には触れられない。
    const webRole = iam.Role.fromRoleArn(this, 'WebRole', props.webRole.roleArn, {
      mutable: true,
    });
    new iam.Policy(this, 'WebSubscriberAccess', {
      roles: [webRole],
      statements: [
        new iam.PolicyStatement({
          actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
          resources: [this.table.tableArn],
          conditions: {
            'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['SUBSCRIBER'] },
          },
        }),
      ],
    });

    if (sesFromEmail === undefined) return;

    const configurationSet = new ses.ConfigurationSet(this, 'ConfigurationSet', {
      configurationSetName: resourceName(stage, 'notification'),
    });
    const defaultBus = events.EventBus.fromEventBusName(this, 'DefaultBus', 'default');
    configurationSet.addEventDestination('BounceAndComplaint', {
      destination: ses.EventDestination.eventBus(defaultBus),
      events: [ses.EmailSendingEvent.BOUNCE, ses.EmailSendingEvent.COMPLAINT],
    });

    const detectorName = resourceName(stage, 'notification-detector');
    this.detector = new nodejs.NodejsFunction(this, 'Detector', {
      functionName: detectorName,
      entry: path.join(repoRoot, 'app/src/notification/detector/handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 256,
      timeout: Duration.minutes(5),
      retryAttempts: 2,
      maxEventAge: Duration.hours(2),
      environment: {
        FEED_TABLE_NAME: props.feedTable.tableName,
        NOTIFICATION_TABLE_NAME: this.table.tableName,
        SECRETS_PARAMETER_PREFIX: secretsPrefix(stage),
        SES_FROM_EMAIL: sesFromEmail,
        SES_CONFIGURATION_SET: configurationSet.configurationSetName,
        SITE_BASE_URL: `https://${props.siteDomainName}`,
        SEND_INTERVAL_MS: String(SEND_INTERVAL_MS),
      },
      logGroup: new logs.LogGroup(this, 'DetectorLogGroup', {
        logGroupName: `/aws/lambda/${detectorName}`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: removalPolicy(stage),
      }),
    });
    props.feedTable.grantReadData(this.detector);
    this.table.grantReadWriteData(this.detector);
    this.detector.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${secretsPrefix(stage)}notification/*`,
        ],
      }),
    );
    this.detector.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [
          `arn:${this.partition}:ses:${this.region}:${this.account}:identity/*`,
          `arn:${this.partition}:ses:${this.region}:${this.account}:configuration-set/${configurationSet.configurationSetName}`,
        ],
        conditions: { StringEquals: { 'ses:FromAddress': sesFromEmail } },
      }),
    );

    new events.Rule(this, 'DetectorSchedule', {
      ruleName: resourceName(stage, 'notification-detect'),
      schedule: events.Schedule.cron(DETECTOR_SCHEDULE),
      targets: [new targets.LambdaFunction(this.detector)],
    });

    const eventsName = resourceName(stage, 'notification-delivery-events');
    this.deliveryEvents = new nodejs.NodejsFunction(this, 'DeliveryEvents', {
      functionName: eventsName,
      entry: path.join(repoRoot, 'app/src/notification/events/handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 128,
      timeout: Duration.seconds(30),
      environment: { NOTIFICATION_TABLE_NAME: this.table.tableName },
      logGroup: new logs.LogGroup(this, 'DeliveryEventsLogGroup', {
        logGroupName: `/aws/lambda/${eventsName}`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: removalPolicy(stage),
      }),
    });
    this.table.grant(this.deliveryEvents, 'dynamodb:UpdateItem');

    new events.Rule(this, 'DeliveryEventsRule', {
      ruleName: resourceName(stage, 'notification-delivery-events'),
      eventPattern: {
        source: ['aws.ses'],
        detailType: ['Email Bounced', 'Email Complaint Received'],
      },
      targets: [new targets.LambdaFunction(this.deliveryEvents)],
    });
  }
}
