import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AuthStack } from '../lib/auth-stack.js';
import { authStackName, type Stage } from '../lib/stage.js';

const SITE = 'd111111abcdef8.cloudfront.net';

function synth(stage: Stage, extra: { sesFromEmail?: string } = {}): Template {
  const app = new App();
  return Template.fromStack(
    new AuthStack(app, 'Test', {
      stage,
      stackName: authStackName(stage),
      siteDomainName: SITE,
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
