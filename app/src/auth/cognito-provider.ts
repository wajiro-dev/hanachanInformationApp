import {
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  GlobalSignOutCommand,
  InitiateAuthCommand,
  ResendConfirmationCodeCommand,
  SignUpCommand,
  type AuthenticationResultType,
  type ConfirmForgotPasswordCommandOutput,
  type ConfirmSignUpCommandOutput,
  type ForgotPasswordCommandOutput,
  type GlobalSignOutCommandOutput,
  type InitiateAuthCommandOutput,
  type ResendConfirmationCodeCommandOutput,
  type SignUpCommandOutput,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { JwtBaseError, JwtExpiredError } from 'aws-jwt-verify/error';
import type { AuthProvider } from './provider.js';
import type { AuthSettings, AuthSettingsLoader } from './settings.js';
import {
  fail,
  ok,
  type AuthErrorKind,
  type AuthResult,
  type AuthTokens,
  type SessionCheck,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 10_000;
const LOCKOUT_MESSAGE = 'Password attempts exceeded';

export interface SendOptions {
  readonly abortSignal?: AbortSignal;
}

export interface CognitoLike {
  send(command: SignUpCommand, options?: SendOptions): Promise<SignUpCommandOutput>;
  send(command: ConfirmSignUpCommand, options?: SendOptions): Promise<ConfirmSignUpCommandOutput>;
  send(
    command: ResendConfirmationCodeCommand,
    options?: SendOptions,
  ): Promise<ResendConfirmationCodeCommandOutput>;
  send(command: InitiateAuthCommand, options?: SendOptions): Promise<InitiateAuthCommandOutput>;
  send(command: ForgotPasswordCommand, options?: SendOptions): Promise<ForgotPasswordCommandOutput>;
  send(
    command: ConfirmForgotPasswordCommand,
    options?: SendOptions,
  ): Promise<ConfirmForgotPasswordCommandOutput>;
  send(command: GlobalSignOutCommand, options?: SendOptions): Promise<GlobalSignOutCommandOutput>;
}

export interface CognitoPasswordDeps {
  readonly settings: AuthSettingsLoader;
  readonly client: CognitoLike;
  readonly timeoutMs?: number;
}

export type CognitoPasswordOperations = Pick<
  AuthProvider,
  | 'signUp'
  | 'confirmSignUp'
  | 'resendConfirmation'
  | 'signIn'
  | 'forgotPassword'
  | 'confirmForgotPassword'
  | 'refresh'
  | 'signOut'
>;

interface Failure {
  readonly name: string;
  readonly message: string;
}

function describeFailure(err: unknown): Failure {
  if (err instanceof Error) return { name: err.name, message: err.message };
  return { name: 'UnknownError', message: '' };
}

function commonKind(name: string): AuthErrorKind | undefined {
  switch (name) {
    case 'LimitExceededException':
    case 'TooManyRequestsException':
    case 'TooManyFailedAttemptsException':
      return 'rate_limited';
    case 'CodeDeliveryFailureException':
    case 'InvalidEmailRoleAccessPolicyException':
      return 'delivery_failed';
    default:
      return undefined;
  }
}

function codeKind(name: string): AuthErrorKind | undefined {
  switch (name) {
    case 'CodeMismatchException':
    case 'UserNotFoundException':
    case 'NotAuthorizedException':
      return 'code_invalid';
    case 'ExpiredCodeException':
      return 'code_expired';
    case 'InvalidPasswordException':
      return 'invalid_password';
    default:
      return undefined;
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toTokens(
  result: AuthenticationResultType | undefined,
  fallbackRefreshToken?: string,
): AuthTokens | undefined {
  const idToken = result?.IdToken;
  const accessToken = result?.AccessToken;
  const refreshToken = result?.RefreshToken ?? fallbackRefreshToken;
  if (!idToken || !accessToken || !refreshToken) return undefined;
  return { idToken, accessToken, refreshToken };
}

export function createCognitoPasswordOperations(
  deps: CognitoPasswordDeps,
): CognitoPasswordOperations {
  const { client } = deps;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const options = (): SendOptions => ({ abortSignal: AbortSignal.timeout(timeoutMs) });
  const clientId = async () => (await deps.settings.get()).clientId;

  return {
    async signUp({ email, password }) {
      const username = normalizeEmail(email);
      try {
        await client.send(
          new SignUpCommand({
            ClientId: await clientId(),
            Username: username,
            Password: password,
            UserAttributes: [{ Name: 'email', Value: username }],
          }),
          options(),
        );
        return ok(undefined);
      } catch (err) {
        const { name } = describeFailure(err);
        if (name === 'UsernameExistsException') {
          try {
            await client.send(
              new ResendConfirmationCodeCommand({ ClientId: await clientId(), Username: username }),
              options(),
            );
          } catch {
            // A confirmed existing user cannot be resent a code; the response stays uniform.
          }
          return ok(undefined);
        }
        const common = commonKind(name);
        if (common) return fail(common);
        if (name === 'InvalidPasswordException') return fail('invalid_password');
        if (name === 'InvalidParameterException') return fail('invalid_input');
        return fail('unavailable');
      }
    },

    async confirmSignUp({ email, code }) {
      try {
        await client.send(
          new ConfirmSignUpCommand({
            ClientId: await clientId(),
            Username: normalizeEmail(email),
            ConfirmationCode: code,
          }),
          options(),
        );
        return ok(undefined);
      } catch (err) {
        const { name } = describeFailure(err);
        if (name === 'TooManyFailedAttemptsException') return fail('rate_limited');
        return fail(codeKind(name) ?? commonKind(name) ?? 'unavailable');
      }
    },

    async resendConfirmation({ email }) {
      try {
        await client.send(
          new ResendConfirmationCodeCommand({
            ClientId: await clientId(),
            Username: normalizeEmail(email),
          }),
          options(),
        );
        return ok(undefined);
      } catch (err) {
        const { name } = describeFailure(err);
        if (name === 'UserNotFoundException' || name === 'InvalidParameterException') {
          return ok(undefined);
        }
        return fail(commonKind(name) ?? 'unavailable');
      }
    },

    async signIn({ email, password }): Promise<AuthResult<AuthTokens>> {
      try {
        const out = await client.send(
          new InitiateAuthCommand({
            AuthFlow: 'USER_PASSWORD_AUTH',
            ClientId: await clientId(),
            AuthParameters: { USERNAME: normalizeEmail(email), PASSWORD: password },
          }),
          options(),
        );
        const tokens = toTokens(out.AuthenticationResult);
        return tokens ? ok(tokens) : fail('unavailable');
      } catch (err) {
        const { name, message } = describeFailure(err);
        if (name === 'NotAuthorizedException') {
          return fail(message.includes(LOCKOUT_MESSAGE) ? 'locked_out' : 'invalid_credentials');
        }
        if (name === 'UserNotFoundException' || name === 'PasswordResetRequiredException') {
          return fail('invalid_credentials');
        }
        if (name === 'UserNotConfirmedException') return fail('unconfirmed');
        return fail(commonKind(name) ?? 'unavailable');
      }
    },

    async forgotPassword({ email }) {
      try {
        await client.send(
          new ForgotPasswordCommand({
            ClientId: await clientId(),
            Username: normalizeEmail(email),
          }),
          options(),
        );
        return ok(undefined);
      } catch (err) {
        const { name } = describeFailure(err);
        if (
          name === 'UserNotFoundException' ||
          name === 'InvalidParameterException' ||
          name === 'NotAuthorizedException'
        ) {
          return ok(undefined);
        }
        return fail(commonKind(name) ?? 'unavailable');
      }
    },

    async confirmForgotPassword({ email, code, newPassword }) {
      try {
        await client.send(
          new ConfirmForgotPasswordCommand({
            ClientId: await clientId(),
            Username: normalizeEmail(email),
            ConfirmationCode: code,
            Password: newPassword,
          }),
          options(),
        );
        return ok(undefined);
      } catch (err) {
        const { name } = describeFailure(err);
        return fail(commonKind(name) ?? codeKind(name) ?? 'unavailable');
      }
    },

    async refresh({ refreshToken }) {
      try {
        const out = await client.send(
          new InitiateAuthCommand({
            AuthFlow: 'REFRESH_TOKEN_AUTH',
            ClientId: await clientId(),
            AuthParameters: { REFRESH_TOKEN: refreshToken },
          }),
          options(),
        );
        const tokens = toTokens(out.AuthenticationResult, refreshToken);
        return tokens ? ok(tokens) : fail('unavailable');
      } catch (err) {
        const { name } = describeFailure(err);
        if (name === 'NotAuthorizedException') return fail('invalid_credentials');
        return fail(commonKind(name) ?? 'unavailable');
      }
    },

    async signOut({ accessToken }) {
      try {
        await client.send(new GlobalSignOutCommand({ AccessToken: accessToken }), options());
      } catch {
        // Sign out is best effort; the browser cookies are cleared regardless.
      }
    },
  };
}

export interface IdTokenVerifier {
  verify(idToken: string): Promise<Record<string, unknown>>;
}

export function createCognitoIdTokenVerifier(settings: AuthSettings): IdTokenVerifier {
  const verifier = CognitoJwtVerifier.create({
    userPoolId: settings.userPoolId,
    tokenUse: 'id',
    clientId: settings.clientId,
  });
  return { verify: async (idToken) => ({ ...(await verifier.verify(idToken)) }) };
}

export interface CognitoAuthDeps extends CognitoPasswordDeps {
  readonly fetch: typeof fetch;
  readonly createVerifier?: (settings: AuthSettings) => IdTokenVerifier;
}

const GOOGLE_IDENTITY_PROVIDER = 'Google';

export function createCognitoAuthProvider(deps: CognitoAuthDeps): AuthProvider {
  const passwordOperations = createCognitoPasswordOperations(deps);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const createVerifier = deps.createVerifier ?? createCognitoIdTokenVerifier;
  let verifier: IdTokenVerifier | undefined;

  const getVerifier = async (): Promise<IdTokenVerifier> => {
    verifier ??= createVerifier(await deps.settings.get());
    return verifier;
  };

  const verifyIdToken = async (idToken: string): Promise<SessionCheck> => {
    try {
      const payload = await (await getVerifier()).verify(idToken);
      const { sub, email } = payload;
      if (typeof sub !== 'string' || sub === '' || typeof email !== 'string' || email === '') {
        return { kind: 'invalid' };
      }
      return { kind: 'ok', user: { id: sub, email } };
    } catch (err) {
      if (err instanceof JwtExpiredError) return { kind: 'expired' };
      if (err instanceof JwtBaseError) return { kind: 'invalid' };
      throw err;
    }
  };

  return {
    ...passwordOperations,

    async startGoogleLogin({ state, codeChallenge }) {
      try {
        const settings = await deps.settings.get();
        const url = new URL(`https://${settings.cognitoDomain}/oauth2/authorize`);
        url.search = new URLSearchParams({
          response_type: 'code',
          client_id: settings.clientId,
          redirect_uri: settings.redirectUri,
          scope: 'openid email',
          identity_provider: GOOGLE_IDENTITY_PROVIDER,
          state,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString();
        return ok({ redirectUrl: url.toString() });
      } catch {
        return fail('unavailable');
      }
    },

    async completeGoogleLogin({ code, codeVerifier }) {
      let response: Response;
      try {
        const settings = await deps.settings.get();
        response = await deps.fetch(`https://${settings.cognitoDomain}/oauth2/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: settings.clientId,
            code,
            redirect_uri: settings.redirectUri,
            code_verifier: codeVerifier,
          }).toString(),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return fail('unavailable');
      }
      if (!response.ok) return fail(response.status < 500 ? 'google_denied' : 'unavailable');
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return fail('unavailable');
      }
      const record = (typeof body === 'object' && body !== null ? body : {}) as Record<
        string,
        unknown
      >;
      const { id_token: idToken, access_token: accessToken, refresh_token: refreshToken } = record;
      if (
        typeof idToken !== 'string' ||
        typeof accessToken !== 'string' ||
        typeof refreshToken !== 'string'
      ) {
        return fail('unavailable');
      }
      try {
        const check = await verifyIdToken(idToken);
        if (check.kind !== 'ok') return fail('google_denied');
      } catch {
        return fail('unavailable');
      }
      return ok({ idToken, accessToken, refreshToken });
    },

    verifySession: (tokens) => verifyIdToken(tokens.idToken),
  };
}
