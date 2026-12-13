import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, SecretValue, Stack, Token, type StackProps } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, secretsPrefix, type Stage } from './stage.js';

const infraRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SITE_NAME = '大場花菜 情報まとめ';
const DEFAULT_SES_REGION = 'ap-northeast-1';

export interface AuthStackProps extends StackProps {
  readonly stage: Stage;
  readonly siteDomainName: string;
  readonly googleClientId: string | undefined;
  readonly sesFromEmail?: string;
  readonly sesRegion?: string;
  /** ドメイン認証済みの SES ドメイン。指定時、そのドメインのアドレスから認証メールを送る。 */
  readonly sesVerifiedDomain?: string;
}

export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool;
  readonly userPoolClient: cognito.UserPoolClient;
  readonly userPoolDomain: cognito.UserPoolDomain;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { stage, siteDomainName, sesFromEmail, googleClientId } = props;
    if (googleClientId === undefined || googleClientId.trim() === '') {
      throw new Error(
        'Context "googleClientId" is required (e.g. cdk deploy -c stage=dev -c googleClientId=<id>.apps.googleusercontent.com)',
      );
    }
    const sesRegion =
      props.sesRegion ?? (Token.isUnresolved(this.region) ? DEFAULT_SES_REGION : this.region);

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: resourceName(stage, 'users'),
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      mfa: cognito.Mfa.OFF,
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      standardAttributes: { email: { required: true, mutable: true } },
      userVerification: {
        emailStyle: cognito.VerificationEmailStyle.CODE,
        emailSubject: `${SITE_NAME} の確認コード`,
        emailBody: `${SITE_NAME} の確認コードは {####} です。このコードは短時間で無効になります。心当たりがない場合は、このメールを破棄してください。`,
      },
      email:
        sesFromEmail === undefined
          ? cognito.UserPoolEmail.withCognito()
          : cognito.UserPoolEmail.withSES({
              fromEmail: sesFromEmail,
              fromName: SITE_NAME,
              sesRegion,
              ...(props.sesVerifiedDomain === undefined
                ? {}
                : { sesVerifiedDomain: props.sesVerifiedDomain }),
            }),
      removalPolicy: removalPolicy(stage),
      deletionProtection: stage === 'prod',
    });

    this.userPoolDomain = this.userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix: `hanachan-${stage}-${this.account}` },
    });

    const google = new cognito.UserPoolIdentityProviderGoogle(this, 'Google', {
      userPool: this.userPool,
      clientId: googleClientId,
      clientSecretValue: SecretValue.secretsManager(`hanachan/${stage}/google-oauth`, {
        jsonField: 'clientSecret',
      }),
      scopes: ['openid', 'email'],
      attributeMapping: {
        email: cognito.ProviderAttribute.GOOGLE_EMAIL,
        custom: { email_verified: cognito.ProviderAttribute.GOOGLE_EMAIL_VERIFIED },
      },
    });

    this.userPoolClient = this.userPool.addClient('AppClient', {
      userPoolClientName: resourceName(stage, 'app'),
      generateSecret: false,
      authFlows: { userPassword: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
        callbackUrls: [`https://${siteDomainName}/auth/callback`],
        logoutUrls: [`https://${siteDomainName}/login`],
      },
      supportedIdentityProviders: [
        cognito.UserPoolClientIdentityProvider.COGNITO,
        cognito.UserPoolClientIdentityProvider.GOOGLE,
      ],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      refreshTokenValidity: Duration.days(1),
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
    });
    this.userPoolClient.node.addDependency(google);

    const preSignUpName = resourceName(stage, 'pre-signup');
    const preSignUp = new nodejs.NodejsFunction(this, 'PreSignUp', {
      functionName: preSignUpName,
      entry: path.join(infraRoot, 'lambda/pre-signup/handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 256,
      timeout: Duration.seconds(10),
      logGroup: new logs.LogGroup(this, 'PreSignUpLogGroup', {
        logGroupName: `/aws/lambda/${preSignUpName}`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: removalPolicy(stage),
      }),
    });
    preSignUp.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:ListUsers',
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminDeleteUser',
          'cognito-idp:AdminSetUserPassword',
          'cognito-idp:AdminLinkProviderForUser',
        ],
        resources: [`arn:${this.partition}:cognito-idp:${this.region}:${this.account}:userpool/*`],
      }),
    );
    this.userPool.addTrigger(cognito.UserPoolOperation.PRE_SIGN_UP, preSignUp);

    new ssm.StringParameter(this, 'AuthConfig', {
      parameterName: `${secretsPrefix(stage)}auth/config`,
      stringValue: this.toJsonString({
        region: this.region,
        userPoolId: this.userPool.userPoolId,
        clientId: this.userPoolClient.userPoolClientId,
        cognitoDomain: `${this.userPoolDomain.domainName}.auth.${this.region}.amazoncognito.com`,
        redirectUri: `https://${siteDomainName}/auth/callback`,
        logoutUri: `https://${siteDomainName}/login`,
      }),
    });
  }
}
