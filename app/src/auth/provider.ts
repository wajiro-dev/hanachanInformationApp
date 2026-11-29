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
