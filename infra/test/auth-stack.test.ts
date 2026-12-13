import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AuthStack } from '../lib/auth-stack.js';
import { authStackName, type Stage } from '../lib/stage.js';

const SITE = 'd111111abcdef8.cloudfront.net';

const GOOGLE_CLIENT_ID = '1234567890-abc.apps.googleusercontent.com';

function synth(
  stage: Stage,
  extra: {
    sesFromEmail?: string;
    sesVerifiedDomain?: string;
    googleClientId?: string | undefined;
  } = {},
): Template {
  const app = new App();
  return Template.fromStack(
    new AuthStack(app, 'Test', {
      stage,
      stackName: authStackName(stage),
      siteDomainName: SITE,
      googleClientId: GOOGLE_CLIENT_ID,
      ...extra,
    }),
  );
}

const dev = synth('dev');
const prod = synth('prod');

describe('user pool', () => {
  it('allows anyone to sign up with an email address and verifies it by code', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolName: 'hanachan-dev-users',
      UsernameAttributes: ['email'],
      AutoVerifiedAttributes: ['email'],
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
      MfaConfiguration: 'OFF',
    });
  });

  it('recovers accounts by email only', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      AccountRecoverySetting: {
        RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }],
      },
    });
  });

  it('uses the same password rules as the app', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      Policies: {
        PasswordPolicy: {
          MinimumLength: 10,
          RequireLowercase: true,
          RequireUppercase: true,
          RequireNumbers: true,
          RequireSymbols: false,
        },
      },
    });
  });

  it('sends code emails that name the site and carry the code placeholder', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      VerificationMessageTemplate: {
        DefaultEmailOption: 'CONFIRM_WITH_CODE',
        EmailSubject: Match.stringLikeRegexp('大場花菜 情報まとめ'),
        EmailMessage: Match.stringLikeRegexp('大場花菜 情報まとめ.*\\{####\\}'),
      },
    });
  });

  it('uses the default Cognito sender without a configured address', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      EmailConfiguration: { EmailSendingAccount: 'COGNITO_DEFAULT' },
    });
  });

  it('sends through SES when a sender address is configured', () => {
    const withSes = synth('dev', { sesFromEmail: 'no-reply@example.com' });
    withSes.hasResourceProperties('AWS::Cognito::UserPool', {
      EmailConfiguration: Match.objectLike({
        EmailSendingAccount: 'DEVELOPER',
        From: Match.stringLikeRegexp('no-reply@example.com'),
      }),
    });
  });

  it('sends from a domain-verified address and authorizes the domain identity', () => {
    const withDomain = synth('dev', {
      sesFromEmail: 'noreply@dev.hanachan-info.com',
      sesVerifiedDomain: 'dev.hanachan-info.com',
    });
    withDomain.hasResourceProperties('AWS::Cognito::UserPool', {
      EmailConfiguration: Match.objectLike({
        EmailSendingAccount: 'DEVELOPER',
        From: Match.stringLikeRegexp('noreply@dev.hanachan-info.com'),
        SourceArn: Match.objectLike({
          'Fn::Join': Match.arrayWith([
            Match.arrayWith([Match.stringLikeRegexp('identity/dev.hanachan-info.com')]),
          ]),
        }),
      }),
    });
  });

  it('keeps the existing SES configuration when no verified domain is given', () => {
    const plain = JSON.stringify(synth('dev', { sesFromEmail: 'no-reply@example.com' }).toJSON());
    expect(plain).toContain('identity/no-reply@example.com');
  });

  it('retains and protects the pool in prod and destroys it in dev', () => {
    prod.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Retain',
      Properties: { DeletionProtection: 'ACTIVE' },
    });
    dev.hasResource('AWS::Cognito::UserPool', { DeletionPolicy: 'Delete' });
  });
});

describe('app client', () => {
  it('is a public client using the password flow and the code grant only', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'hanachan-dev-app',
      GenerateSecret: false,
      ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_PASSWORD_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']),
      AllowedOAuthFlows: ['code'],
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthScopes: Match.arrayWith(['openid', 'email']),
    });
  });

  it('sends callbacks and sign-outs to the site domain', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      CallbackURLs: [`https://${SITE}/auth/callback`],
      LogoutURLs: [`https://${SITE}/login`],
    });
  });

  it('hides whether a user exists and revokes tokens', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      PreventUserExistenceErrors: 'ENABLED',
      EnableTokenRevocation: true,
    });
  });

  it('keeps the session for one day and short lived id and access tokens', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      RefreshTokenValidity: 24 * 60,
      AccessTokenValidity: 60,
      IdTokenValidity: 60,
      TokenValidityUnits: { RefreshToken: 'minutes', AccessToken: 'minutes', IdToken: 'minutes' },
    });
  });
});

describe('domain', () => {
  it('uses a deterministic prefix per stage and account', () => {
    const json = JSON.stringify(dev.findResources('AWS::Cognito::UserPoolDomain'));
    expect(json).toContain('hanachan-dev-');
    expect(json).toContain('AWS::AccountId');
    const prodJson = JSON.stringify(prod.findResources('AWS::Cognito::UserPoolDomain'));
    expect(prodJson).toContain('hanachan-prod-');
  });
});

describe('Google identity provider', () => {
  it('uses the configured client id, the Secrets Manager secret and the verified email', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolIdentityProvider', {
      ProviderName: 'Google',
      ProviderType: 'Google',
      ProviderDetails: Match.objectLike({
        client_id: GOOGLE_CLIENT_ID,
        authorize_scopes: 'openid email',
      }),
      AttributeMapping: Match.objectLike({ email: 'email', email_verified: 'email_verified' }),
    });
    const details = JSON.stringify(dev.findResources('AWS::Cognito::UserPoolIdentityProvider'));
    expect(details).toContain('secretsmanager:hanachan/dev/google-oauth');
    expect(details).toContain('clientSecret');
  });

  it('lets the app client sign in with Google as well', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      SupportedIdentityProviders: ['COGNITO', 'Google'],
    });
  });

  it('fails synthesis with a clear message when the client id is missing', () => {
    expect(() => synth('dev', { googleClientId: undefined })).toThrow(/googleClientId/);
    expect(() => synth('dev', { googleClientId: '' })).toThrow(/googleClientId/);
  });
});

describe('pre sign-up trigger', () => {
  it('is a Node.js 24 function attached to the pre sign-up event', () => {
    dev.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Handler: 'index.handler',
    });
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      LambdaConfig: { PreSignUp: Match.anyValue() },
    });
    dev.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      Principal: 'cognito-idp.amazonaws.com',
    });
  });

  it('may only link, create, delete and look up users in user pools of this account', () => {
    const policies = Object.values(dev.findResources('AWS::IAM::Policy'));
    const statements = policies.flatMap(
      (p) =>
        (p.Properties as { PolicyDocument: { Statement: unknown[] } }).PolicyDocument.Statement,
    ) as { Action: string | string[]; Resource: unknown }[];
    const cognitoStatements = statements.filter((s) =>
      [s.Action].flat().some((a) => a.startsWith('cognito-idp:')),
    );
    expect(cognitoStatements).toHaveLength(1);
    expect([cognitoStatements[0]?.Action].flat().sort()).toEqual([
      'cognito-idp:AdminCreateUser',
      'cognito-idp:AdminDeleteUser',
      'cognito-idp:AdminLinkProviderForUser',
      'cognito-idp:AdminSetUserPassword',
      'cognito-idp:ListUsers',
    ]);
    const resource = JSON.stringify(cognitoStatements[0]?.Resource);
    expect(resource).toContain(':cognito-idp:');
    expect(resource).toContain('userpool/*');
    for (const s of statements) {
      expect([s.Action].flat()).not.toContain('*');
    }
  });

  it('keeps its logs for one month', () => {
    dev.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });
});

describe('auth settings for the app', () => {
  it('writes the settings the app reads to the stage parameter', () => {
    dev.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/hanachan/dev/auth/config',
      Type: 'String',
    });
    const parameter = JSON.stringify(dev.findResources('AWS::SSM::Parameter'));
    for (const key of [
      'region',
      'userPoolId',
      'clientId',
      'cognitoDomain',
      'redirectUri',
      'logoutUri',
    ]) {
      expect(parameter).toContain(key);
    }
    expect(parameter).toContain(`https://${SITE}/auth/callback`);
    expect(parameter).toContain(`https://${SITE}/login`);
    expect(parameter).toContain('.auth.');
    expect(parameter).toContain('amazoncognito.com');
  });

  it('uses the stage prefix in prod', () => {
    prod.hasResourceProperties('AWS::SSM::Parameter', { Name: '/hanachan/prod/auth/config' });
  });
});
