import { randomBytes } from 'node:crypto';
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminLinkProviderForUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type AdminCreateUserCommandOutput,
  type AdminDeleteUserCommandOutput,
  type AdminLinkProviderForUserCommandOutput,
  type AdminSetUserPasswordCommandOutput,
  type ListUsersCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreSignUpTriggerEvent } from 'aws-lambda';

export interface PreSignUpCognito {
  send(command: ListUsersCommand): Promise<ListUsersCommandOutput>;
  send(command: AdminDeleteUserCommand): Promise<AdminDeleteUserCommandOutput>;
  send(command: AdminCreateUserCommand): Promise<AdminCreateUserCommandOutput>;
  send(command: AdminSetUserPasswordCommand): Promise<AdminSetUserPasswordCommandOutput>;
  send(command: AdminLinkProviderForUserCommand): Promise<AdminLinkProviderForUserCommandOutput>;
}

export interface PreSignUpDeps {
  readonly cognito: PreSignUpCognito;
}

export type PreSignUpHandler = (event: PreSignUpTriggerEvent) => Promise<PreSignUpTriggerEvent>;

const EXTERNAL_PROVIDER_TRIGGER = 'PreSignUp_ExternalProvider';
const EXTERNAL_USER_STATUS = 'EXTERNAL_PROVIDER';
const UNCONFIRMED_USER_STATUS = 'UNCONFIRMED';
const GOOGLE = 'Google';

function randomPassword(): string {
  return `${randomBytes(24).toString('base64url')}Aa1!`;
}

export function createPreSignUpHandler({ cognito }: PreSignUpDeps): PreSignUpHandler {
  return async (event) => {
    if (event.triggerSource !== EXTERNAL_PROVIDER_TRIGGER) return event;

    const attributes = event.request.userAttributes;
    const email = attributes.email?.trim().toLowerCase();
    if (!email || attributes.email_verified !== 'true') throw new Error('google_email_unverified');
    if (/["\\]/.test(email)) throw new Error('invalid_email');

    const separator = event.userName.indexOf('_');
    if (separator < 1 || event.userName.slice(0, separator).toLowerCase() !== 'google') {
      throw new Error('unsupported_identity_provider');
    }
    const providerUserId = event.userName.slice(separator + 1);
    const userPoolId = event.userPoolId;

    const found = await cognito.send(
      new ListUsersCommand({ UserPoolId: userPoolId, Filter: `email = "${email}"`, Limit: 10 }),
    );
    let native = (found.Users ?? []).find((user) => user.UserStatus !== EXTERNAL_USER_STATUS);
    if (native?.UserStatus === UNCONFIRMED_USER_STATUS && native.Username) {
      await cognito.send(
        new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: native.Username }),
      );
      native = undefined;
    }

    let nativeUsername = native?.Username;
    if (nativeUsername === undefined) {
      const created = await cognito.send(
        new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: email,
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
          MessageAction: 'SUPPRESS',
        }),
      );
      nativeUsername = created.User?.Username ?? email;
      await cognito.send(
        new AdminSetUserPasswordCommand({
          UserPoolId: userPoolId,
          Username: nativeUsername,
          Password: randomPassword(),
          Permanent: true,
        }),
      );
    }

    await cognito.send(
      new AdminLinkProviderForUserCommand({
        UserPoolId: userPoolId,
        DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: nativeUsername },
        SourceUser: {
          ProviderName: GOOGLE,
          ProviderAttributeName: 'Cognito_Subject',
          ProviderAttributeValue: providerUserId,
        },
      }),
    );
    return event;
  };
}

export const handler: PreSignUpHandler = createPreSignUpHandler({
  cognito: new CognitoIdentityProviderClient({}),
});
