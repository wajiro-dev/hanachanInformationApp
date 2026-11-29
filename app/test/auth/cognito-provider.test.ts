import {
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  GlobalSignOutCommand,
  InitiateAuthCommand,
  ResendConfirmationCodeCommand,
  SignUpCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { describe, expect, it, vi } from 'vitest';
import {
  createCognitoPasswordOperations,
  type CognitoLike,
} from '../../src/auth/cognito-provider.js';
import type { AuthSettings, AuthSettingsLoader } from '../../src/auth/settings.js';

const settings: AuthSettings = {
  region: 'ap-northeast-1',
  userPoolId: 'ap-northeast-1_abc',
  clientId: 'client123',
  cognitoDomain: 'example.auth.ap-northeast-1.amazoncognito.com',
  redirectUri: 'https://d111.cloudfront.net/auth/callback',
  logoutUri: 'https://d111.cloudfront.net/login',
};

const loader: AuthSettingsLoader = { get: async () => settings };

class NamedError extends Error {
  constructor(name: string, message = name) {
    super(message);
    this.name = name;
  }
}

type Handler = (command: unknown) => unknown;

function setup(handler: Handler) {
  const calls: unknown[] = [];
  const send = vi.fn(async (command: unknown) => {
    calls.push(command);
    return handler(command);
  });
  const ops = createCognitoPasswordOperations({
    settings: loader,
    client: { send } as unknown as CognitoLike,
  });
  return { ops, calls, send };
}

const tokensOut = {
  AuthenticationResult: { IdToken: 'id', AccessToken: 'at', RefreshToken: 'rt' },
};

describe('signUp', () => {
  it('signs up with the normalized email and the client id only', async () => {
    const { ops, calls } = setup(() => ({}));
    const res = await ops.signUp({ email: ' Fan@Example.com ', password: 'Abcdefgh12' });
    expect(res.ok).toBe(true);
    const cmd = calls[0] as SignUpCommand;
    expect(cmd).toBeInstanceOf(SignUpCommand);
    expect(cmd.input).toMatchObject({
      ClientId: 'client123',
      Username: 'fan@example.com',
      Password: 'Abcdefgh12',
      UserAttributes: [{ Name: 'email', Value: 'fan@example.com' }],
    });
  });

  it('returns success for an existing user and resends the code', async () => {
    const { ops, calls } = setup((c) => {
      if (c instanceof SignUpCommand) throw new NamedError('UsernameExistsException');
      return {};
    });
    const res = await ops.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
    expect(res.ok).toBe(true);
    expect(calls[1]).toBeInstanceOf(ResendConfirmationCodeCommand);
  });

  it('ignores a failed resend for a confirmed existing user', async () => {
    const { ops } = setup((c) => {
      if (c instanceof SignUpCommand) throw new NamedError('UsernameExistsException');
      throw new NamedError('InvalidParameterException');
    });
    const res = await ops.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
    expect(res.ok).toBe(true);
  });

  it.each([
    ['InvalidPasswordException', 'invalid_password'],
    ['InvalidParameterException', 'invalid_input'],
    ['CodeDeliveryFailureException', 'delivery_failed'],
    ['InvalidEmailRoleAccessPolicyException', 'delivery_failed'],
    ['LimitExceededException', 'rate_limited'],
    ['TooManyRequestsException', 'rate_limited'],
    ['InternalErrorException', 'unavailable'],
  ])('maps %s to %s', async (name, kind) => {
    const { ops } = setup(() => {
      throw new NamedError(name);
    });
    const res = await ops.signUp({ email: 'fan@example.com', password: 'Abcdefgh12' });
    expect(res).toEqual({ ok: false, error: { kind } });
  });
});

describe('confirmSignUp and resend', () => {
  it('confirms with the code', async () => {
    const { ops, calls } = setup(() => ({}));
    const res = await ops.confirmSignUp({ email: 'Fan@Example.com', code: '123456' });
    expect(res.ok).toBe(true);
    expect((calls[0] as ConfirmSignUpCommand).input).toMatchObject({
      Username: 'fan@example.com',
      ConfirmationCode: '123456',
    });
  });

  it.each([
    ['CodeMismatchException', 'code_invalid'],
    ['ExpiredCodeException', 'code_expired'],
    ['UserNotFoundException', 'code_invalid'],
    ['NotAuthorizedException', 'code_invalid'],
    ['TooManyFailedAttemptsException', 'rate_limited'],
    ['InternalErrorException', 'unavailable'],
  ])('maps %s to %s when confirming', async (name, kind) => {
    const { ops } = setup(() => {
      throw new NamedError(name);
    });
    const res = await ops.confirmSignUp({ email: 'fan@example.com', code: '1' });
    expect(res).toEqual({ ok: false, error: { kind } });
  });

  it('resends the code', async () => {
    const { ops, calls } = setup(() => ({}));
    expect((await ops.resendConfirmation({ email: 'fan@example.com' })).ok).toBe(true);
    expect(calls[0]).toBeInstanceOf(ResendConfirmationCodeCommand);
  });

  it.each([
    ['UserNotFoundException', true],
    ['InvalidParameterException', true],
    ['CodeDeliveryFailureException', false],
    ['LimitExceededException', false],
  ])('resend with %s is ok=%s', async (name, isOk) => {
    const { ops } = setup(() => {
      throw new NamedError(name);
    });
    expect((await ops.resendConfirmation({ email: 'fan@example.com' })).ok).toBe(isOk);
  });
});

describe('signIn', () => {
  it('uses the password flow with the client id only and returns the tokens', async () => {
    const { ops, calls } = setup(() => tokensOut);
    const res = await ops.signIn({ email: 'Fan@Example.com', password: 'Abcdefgh12' });
    expect(res).toEqual({
      ok: true,
      value: { idToken: 'id', accessToken: 'at', refreshToken: 'rt' },
    });
    const cmd = calls[0] as InitiateAuthCommand;
    expect(cmd.input).toMatchObject({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: 'client123',
      AuthParameters: { USERNAME: 'fan@example.com', PASSWORD: 'Abcdefgh12' },
    });
  });

  it('treats an unexpected challenge as unavailable', async () => {
    const { ops } = setup(() => ({ ChallengeName: 'SOFTWARE_TOKEN_MFA' }));
    const res = await ops.signIn({ email: 'fan@example.com', password: 'Abcdefgh12' });
    expect(res).toEqual({ ok: false, error: { kind: 'unavailable' } });
  });

  it('maps wrong credentials and unknown users to the same error', async () => {
    for (const name of ['NotAuthorizedException', 'UserNotFoundException']) {
      const { ops } = setup(() => {
        throw new NamedError(name, 'Incorrect username or password.');
      });
      const res = await ops.signIn({ email: 'fan@example.com', password: 'x' });
      expect(res).toEqual({ ok: false, error: { kind: 'invalid_credentials' } });
    }
  });

  it('detects the lockout from the Cognito message', async () => {
    const { ops } = setup(() => {
      throw new NamedError('NotAuthorizedException', 'Password attempts exceeded');
    });
    const res = await ops.signIn({ email: 'fan@example.com', password: 'x' });
    expect(res).toEqual({ ok: false, error: { kind: 'locked_out' } });
  });

  it('maps an unconfirmed user and rate limits', async () => {
    const unconfirmed = setup(() => {
      throw new NamedError('UserNotConfirmedException');
    });
    expect(await unconfirmed.ops.signIn({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      error: { kind: 'unconfirmed' },
    });
    const limited = setup(() => {
      throw new NamedError('TooManyRequestsException');
    });
    expect(await limited.ops.signIn({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      error: { kind: 'rate_limited' },
    });
  });

  it('maps a timeout to unavailable', async () => {
    const { ops } = setup(() => {
      throw new NamedError('AbortError');
    });
    const res = await ops.signIn({ email: 'a@b.co', password: 'x' });
    expect(res).toEqual({ ok: false, error: { kind: 'unavailable' } });
  });

  it('never exposes the password in the error', async () => {
    const { ops } = setup(() => {
      throw new NamedError('InternalErrorException', 'boom Abcdefgh12');
    });
    const res = await ops.signIn({ email: 'a@b.co', password: 'Abcdefgh12' });
    expect(JSON.stringify(res)).not.toContain('Abcdefgh12');
  });
});

describe('password reset', () => {
  it('requests a reset code', async () => {
    const { ops, calls } = setup(() => ({}));
    expect((await ops.forgotPassword({ email: 'Fan@Example.com' })).ok).toBe(true);
    expect((calls[0] as ForgotPasswordCommand).input).toMatchObject({
      ClientId: 'client123',
      Username: 'fan@example.com',
    });
  });

  it.each([
    ['UserNotFoundException', true],
    ['InvalidParameterException', true],
    ['NotAuthorizedException', true],
    ['CodeDeliveryFailureException', false],
    ['LimitExceededException', false],
    ['InternalErrorException', false],
  ])('forgot with %s is ok=%s', async (name, isOk) => {
    const { ops } = setup(() => {
      throw new NamedError(name);
    });
    expect((await ops.forgotPassword({ email: 'fan@example.com' })).ok).toBe(isOk);
  });

  it('confirms a new password', async () => {
    const { ops, calls } = setup(() => ({}));
    const res = await ops.confirmForgotPassword({
      email: 'Fan@Example.com',
      code: '123456',
      newPassword: 'Newpassw0rd1',
    });
    expect(res.ok).toBe(true);
    expect((calls[0] as ConfirmForgotPasswordCommand).input).toMatchObject({
      Username: 'fan@example.com',
      ConfirmationCode: '123456',
      Password: 'Newpassw0rd1',
    });
  });

  it.each([
    ['CodeMismatchException', 'code_invalid'],
    ['ExpiredCodeException', 'code_expired'],
    ['InvalidPasswordException', 'invalid_password'],
    ['UserNotFoundException', 'code_invalid'],
    ['LimitExceededException', 'rate_limited'],
    ['TooManyFailedAttemptsException', 'rate_limited'],
  ])('maps %s to %s on reset', async (name, kind) => {
    const { ops } = setup(() => {
      throw new NamedError(name);
    });
    const res = await ops.confirmForgotPassword({
      email: 'fan@example.com',
      code: '1',
      newPassword: 'Newpassw0rd1',
    });
    expect(res).toEqual({ ok: false, error: { kind } });
  });
});

describe('refresh and sign out', () => {
  it('refreshes with the refresh token and keeps it', async () => {
    const { ops, calls } = setup(() => ({
      AuthenticationResult: { IdToken: 'id2', AccessToken: 'at2' },
    }));
    const res = await ops.refresh({ refreshToken: 'rt' });
    expect(res).toEqual({
      ok: true,
      value: { idToken: 'id2', accessToken: 'at2', refreshToken: 'rt' },
    });
    expect((calls[0] as InitiateAuthCommand).input).toMatchObject({
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      AuthParameters: { REFRESH_TOKEN: 'rt' },
    });
  });

  it('fails the refresh when the token is rejected', async () => {
    const { ops } = setup(() => {
      throw new NamedError('NotAuthorizedException', 'Refresh Token has expired');
    });
    const res = await ops.refresh({ refreshToken: 'rt' });
    expect(res.ok).toBe(false);
  });

  it('signs out globally and swallows failures', async () => {
    const { ops, calls } = setup(() => {
      throw new NamedError('NotAuthorizedException');
    });
    await expect(ops.signOut({ accessToken: 'at' })).resolves.toBeUndefined();
    expect(calls[0]).toBeInstanceOf(GlobalSignOutCommand);
    expect((calls[0] as GlobalSignOutCommand).input).toMatchObject({ AccessToken: 'at' });
  });
});
