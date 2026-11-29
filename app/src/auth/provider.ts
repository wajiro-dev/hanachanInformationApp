import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { SSMClient } from '@aws-sdk/client-ssm';
import { createAwsSecretProvider } from '../services/secrets.js';
import type { ServiceDefinition } from '../services/registry.js';
import { createCognitoAuthProvider } from './cognito-provider.js';
import { createLocalAuthProvider } from './local-provider.js';
import { createAuthSettingsLoader } from './settings.js';
import type { AuthResult, AuthTokens, GoogleLoginStart, SessionCheck } from './types.js';

export interface AuthProvider {
  signUp(input: { email: string; password: string }): Promise<AuthResult<void>>;
  confirmSignUp(input: { email: string; code: string }): Promise<AuthResult<void>>;
  resendConfirmation(input: { email: string }): Promise<AuthResult<void>>;
  signIn(input: { email: string; password: string }): Promise<AuthResult<AuthTokens>>;
  forgotPassword(input: { email: string }): Promise<AuthResult<void>>;
  confirmForgotPassword(input: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<AuthResult<void>>;
  startGoogleLogin(input: {
    state: string;
    codeChallenge: string;
  }): Promise<AuthResult<GoogleLoginStart>>;
  completeGoogleLogin(input: {
    code: string;
    codeVerifier: string;
  }): Promise<AuthResult<AuthTokens>>;
  verifySession(tokens: AuthTokens): Promise<SessionCheck>;
  refresh(input: { refreshToken: string }): Promise<AuthResult<AuthTokens>>;
  signOut(input: { accessToken: string }): Promise<void>;
}

export const authProviderDefinition: ServiceDefinition<AuthProvider> = {
  name: 'auth',
  createLocal: () => createLocalAuthProvider(),
  createAws: (_context, aws) =>
    createCognitoAuthProvider({
      settings: createAuthSettingsLoader(
        createAwsSecretProvider(new SSMClient({ region: aws.region }), aws.secretsPrefix),
      ),
      client: new CognitoIdentityProviderClient({ region: aws.region }),
      fetch,
    }),
};
