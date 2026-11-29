import type { CurrentUser } from '../http/feature-module.js';

export interface AuthTokens {
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
}

export type AuthErrorKind =
  | 'invalid_input'
  | 'invalid_password'
  | 'invalid_credentials'
  | 'unconfirmed'
  | 'locked_out'
  | 'code_invalid'
  | 'code_expired'
  | 'delivery_failed'
  | 'rate_limited'
  | 'google_denied'
  | 'google_email_unverified'
  | 'unavailable';

export interface AuthError {
  readonly kind: AuthErrorKind;
}

export type AuthResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AuthError };

export type SessionCheck =
  | { readonly kind: 'ok'; readonly user: CurrentUser }
  | { readonly kind: 'expired' }
  | { readonly kind: 'invalid' };

export interface GoogleLoginStart {
  readonly redirectUrl: string;
}

export function ok<T>(value: T): AuthResult<T> {
  return { ok: true, value };
}

export function fail<T = never>(kind: AuthErrorKind): AuthResult<T> {
  return { ok: false, error: { kind } };
}
