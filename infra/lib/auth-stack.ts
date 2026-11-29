import { Duration, Stack, Token, type StackProps } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, type Stage } from './stage.js';

const SITE_NAME = '大場花菜 情報まとめ';
const DEFAULT_SES_REGION = 'ap-northeast-1';

export interface AuthStackProps extends StackProps {
  readonly stage: Stage;
  readonly siteDomainName: string;
  readonly sesFromEmail?: string;
  readonly sesRegion?: string;
}

export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool;
  readonly userPoolClient: cognito.UserPoolClient;
  readonly userPoolDomain: cognito.UserPoolDomain;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { stage, siteDomainName, sesFromEmail } = props;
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
            }),
      removalPolicy: removalPolicy(stage),
      deletionProtection: stage === 'prod',
    });

    this.userPoolDomain = this.userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix: `hanachan-${stage}-${this.account}` },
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
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      refreshTokenValidity: Duration.days(1),
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
    });
  }
}
