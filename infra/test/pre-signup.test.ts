import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminLinkProviderForUserCommand,
  AdminSetUserPasswordCommand,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { createPreSignUpHandler, type PreSignUpCognito } from '../lambda/pre-signup/handler.js';

const POOL = 'ap-northeast-1_pool';

function event(
  triggerSource: string,
  userName: string,
  attributes: Record<string, string>,
): PreSignUpTriggerEvent {
  return {
    version: '1',
    region: 'ap-northeast-1',
    userPoolId: POOL,
    userName,
    callerContext: { awsSdkVersion: 'x', clientId: 'client' },
    triggerSource: triggerSource as PreSignUpTriggerEvent['triggerSource'],
    request: { userAttributes: attributes, validationData: {} },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  };
}

const google = (attrs: Record<string, string> = {}) =>
  event('PreSignUp_ExternalProvider', 'Google_1234', {
    email: 'Fan@Example.com',
    email_verified: 'true',
    ...attrs,
  });

function setup(users: UserType[] = [], createdUsername = 'native-uuid') {
  const calls: unknown[] = [];
  const send = vi.fn(async (command: unknown) => {
    calls.push(command);
    if (command instanceof ListUsersCommand) return { Users: users };
    if (command instanceof AdminCreateUserCommand) return { User: { Username: createdUsername } };
    return {};
  });
  const handler = createPreSignUpHandler({ cognito: { send } as unknown as PreSignUpCognito });
  return { handler, calls, send };
}

const names = (calls: unknown[]) =>
  calls.map((c) => (c as { constructor: { name: string } }).constructor.name);

describe('non-Google sign-ups', () => {
  it.each(['PreSignUp_SignUp', 'PreSignUp_AdminCreateUser'])(
    'passes %s through untouched',
    async (source) => {
      const { handler, calls } = setup();
      const input = event(source, 'someone', { email: 'a@b.co' });
      expect(await handler(input)).toBe(input);
      expect(calls).toHaveLength(0);
    },
  );
});

describe('Google sign-in', () => {
  it('rejects an unverified email without calling Cognito', async () => {
    const { handler, calls } = setup();
    await expect(handler(google({ email_verified: 'false' }))).rejects.toThrow(
      'google_email_unverified',
    );
    expect(calls).toHaveLength(0);
  });

  it('rejects a missing email', async () => {
    const { handler, calls } = setup();
    const input = event('PreSignUp_ExternalProvider', 'Google_1', { email_verified: 'true' });
    await expect(handler(input)).rejects.toThrow('google_email_unverified');
    expect(calls).toHaveLength(0);
  });

  it('rejects providers other than Google', async () => {
    const { handler, calls } = setup();
    const input = event('PreSignUp_ExternalProvider', 'Facebook_1', {
      email: 'a@b.co',
      email_verified: 'true',
    });
    await expect(handler(input)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('rejects emails that could break the lookup filter', async () => {
    const { handler, calls } = setup();
    await expect(handler(google({ email: 'a"b@example.com' }))).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('links Google to an existing confirmed password profile', async () => {
    const { handler, calls } = setup([
      { Username: 'native-1', UserStatus: 'CONFIRMED' },
      { Username: 'Google_1234', UserStatus: 'EXTERNAL_PROVIDER' },
    ]);
    const input = google();
    expect(await handler(input)).toBe(input);
    expect(names(calls)).toEqual(['ListUsersCommand', 'AdminLinkProviderForUserCommand']);
    expect((calls[0] as ListUsersCommand).input).toMatchObject({
      UserPoolId: POOL,
      Filter: 'email = "fan@example.com"',
    });
    expect((calls[1] as AdminLinkProviderForUserCommand).input).toEqual({
      UserPoolId: POOL,
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: 'native-1' },
      SourceUser: {
        ProviderName: 'Google',
        ProviderAttributeName: 'Cognito_Subject',
        ProviderAttributeValue: '1234',
      },
    });
  });

  it('deletes an unconfirmed password profile, recreates it verified and links', async () => {
    const { handler, calls } = setup(
      [{ Username: 'squatter', UserStatus: 'UNCONFIRMED' }],
      'fresh-uuid',
    );
    await handler(google());
    expect(names(calls)).toEqual([
      'ListUsersCommand',
      'AdminDeleteUserCommand',
      'AdminCreateUserCommand',
      'AdminSetUserPasswordCommand',
      'AdminLinkProviderForUserCommand',
    ]);
    expect((calls[1] as AdminDeleteUserCommand).input).toEqual({
      UserPoolId: POOL,
      Username: 'squatter',
    });
    expect((calls[4] as AdminLinkProviderForUserCommand).input.DestinationUser).toEqual({
      ProviderName: 'Cognito',
      ProviderAttributeValue: 'fresh-uuid',
    });
  });

  it('creates a verified password profile with a random permanent password when none exists', async () => {
    const { handler, calls } = setup([], 'created-uuid');
    await handler(google());
    expect(names(calls)).toEqual([
      'ListUsersCommand',
      'AdminCreateUserCommand',
      'AdminSetUserPasswordCommand',
      'AdminLinkProviderForUserCommand',
    ]);
    const create = (calls[1] as AdminCreateUserCommand).input;
    expect(create).toMatchObject({
      UserPoolId: POOL,
      Username: 'fan@example.com',
      MessageAction: 'SUPPRESS',
    });
    expect(create.UserAttributes).toEqual(
      expect.arrayContaining([
        { Name: 'email', Value: 'fan@example.com' },
        { Name: 'email_verified', Value: 'true' },
      ]),
    );
    const setPassword = (calls[2] as AdminSetUserPasswordCommand).input;
    expect(setPassword).toMatchObject({
      UserPoolId: POOL,
      Username: 'created-uuid',
      Permanent: true,
    });
    const password = setPassword.Password ?? '';
    expect(password.length).toBeGreaterThanOrEqual(32);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[0-9]/);
  });

  it('uses a different random password each time', async () => {
    const one = setup();
    const two = setup();
    await one.handler(google());
    await two.handler(google());
    const a = (one.calls[2] as AdminSetUserPasswordCommand).input.Password;
    const b = (two.calls[2] as AdminSetUserPasswordCommand).input.Password;
    expect(a).not.toBe(b);
  });

  it('keeps provider user ids that contain underscores and normalizes the provider name', async () => {
    const { handler, calls } = setup([{ Username: 'n', UserStatus: 'CONFIRMED' }]);
    await handler(
      event('PreSignUp_ExternalProvider', 'google_12_34', {
        email: 'a@b.co',
        email_verified: 'true',
      }),
    );
    expect((calls[1] as AdminLinkProviderForUserCommand).input.SourceUser).toMatchObject({
      ProviderName: 'Google',
      ProviderAttributeValue: '12_34',
    });
  });

  it('propagates a failed link so the sign-in fails', async () => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof ListUsersCommand)
        return { Users: [{ Username: 'n', UserStatus: 'CONFIRMED' }] };
      throw new Error('link failed');
    });
    const handler = createPreSignUpHandler({ cognito: { send } as unknown as PreSignUpCognito });
    await expect(handler(google())).rejects.toThrow('link failed');
  });

  it('never puts the email into error messages', async () => {
    const { handler } = setup();
    const error = await handler(google({ email_verified: 'false' })).catch((e: unknown) => e);
    expect((error as Error).message).not.toContain('example.com');
  });
});
