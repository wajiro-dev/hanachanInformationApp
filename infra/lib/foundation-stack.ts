import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import type * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import { redirectFunctionCode } from './redirect-function.js';
import { removalPolicy, resourceName, secretsPrefix, type Stage } from './stage.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface CustomDomain {
  readonly hostName: string;
  /** us-east-1 の証明書(DomainCertStack)。 */
  readonly certificate: acm.ICertificate;
}

export interface FoundationStackProps extends StackProps {
  readonly stage: Stage;
  /** 指定時だけ、CloudFront に別名・証明書・旧 URL のリダイレクトを付ける。 */
  readonly customDomain?: CustomDomain;
}

export class FoundationStack extends Stack {
  readonly distribution: cloudfront.Distribution;
  /** Web アプリ(Lambda)の実行ロール。他スタックが読み取り権限を付与するために公開する。 */
  readonly executionRole: iam.Role;

  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, {
      terminationProtection: props.stage === 'prod',
      ...(props.customDomain === undefined ? {} : { crossRegionReferences: true }),
      ...props,
    });
    const { stage } = props;
    const functionName = resourceName(stage, 'app');
    const prefix = secretsPrefix(stage);

    const logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: removalPolicy(stage),
    });

    const role = new iam.Role(this, 'ExecutionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    this.executionRole = role;
    logGroup.grantWrite(role);
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [`arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${prefix}*`],
      }),
    );

    const fn = new lambda.DockerImageFunction(this, 'Function', {
      functionName,
      code: lambda.DockerImageCode.fromImageAsset(repoRoot, {
        file: 'app/Dockerfile',
        platform: Platform.LINUX_AMD64,
      }),
      architecture: lambda.Architecture.X86_64,
      memorySize: 512,
      timeout: Duration.seconds(30),
      role,
      logGroup,
      environment: {
        APP_STAGE: stage,
        CONNECTION_MODE: 'aws',
        SECRETS_PARAMETER_PREFIX: prefix,
        // フィードのテーブル名は規約から導出する(FeedStack への依存を作らない)
        FEED_TABLE_NAME: resourceName(stage, 'feed'),
        // 通知のテーブル名も規約から導出する(NotificationStack への依存を作らない)
        NOTIFICATION_TABLE_NAME: resourceName(stage, 'notification'),
        // チャットの利用カウンターのテーブル名も規約から導出する(ChatStack への依存を作らない)
        CHAT_TABLE_NAME: resourceName(stage, 'chat'),
        PORT: '8080',
        AWS_LWA_READINESS_CHECK_PATH: '/healthz',
        // 関数 URL の invokeMode(RESPONSE_STREAM)と一致させる
        AWS_LWA_INVOKE_MODE: 'response_stream',
      },
    });

    const functionUrl = fn.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.AWS_IAM,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    const { customDomain } = props;
    const redirect =
      customDomain === undefined
        ? undefined
        : new cloudfront.Function(this, 'RedirectToCustomDomain', {
            functionName: resourceName(stage, 'redirect-to-domain'),
            comment: `Redirect other hosts to ${customDomain.hostName}`,
            code: cloudfront.FunctionCode.fromInline(redirectFunctionCode(customDomain.hostName)),
          });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `${functionName} foundation`,
      ...(customDomain === undefined
        ? {}
        : {
            domainNames: [customDomain.hostName],
            certificate: customDomain.certificate,
            minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
          }),
      defaultBehavior: {
        ...(redirect === undefined
          ? {}
          : {
              functionAssociations: [
                { function: redirect, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
              ],
            }),
        origin: origins.FunctionUrlOrigin.withOriginAccessControl(functionUrl),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      },
    });

    new CfnOutput(this, 'SiteUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
    });
  }
}
