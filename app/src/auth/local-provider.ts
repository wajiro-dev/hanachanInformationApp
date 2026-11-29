import { randomUUID } from 'node:crypto';
import { checkPasswordPolicy } from './password-policy.js';
import type { AuthProvider } from './provider.js';
import { fail, ok, type AuthResult, type AuthTokens, type SessionCheck } from './types.js';

export const LOCAL_CODE = '000000';
export const LOCAL_GOOGLE_CODE = 'local-google';
export const LOCAL_GOOGLE_EMAIL = 'local-google@example.com';

const ID_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

export interface LocalAuthProviderOptions {
  readonly now?: () => number;
  readonly deliveryFails?: () => boolean;
}

interface LocalUser {
  readonly id: string;
  readonly email: string;
  password: string;
  confirmed: boolean;
  failedAttempts: number;
  lockedUntil: number;
  resetPending: boolean;
}

interface LocalSession {
  readonly userId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  idExpiresAt: number;
}

interface LocalRefresh {
  readonly userId: string;
  readonly expiresAt: number;
}

export function createLocalAuthProvider(options: LocalAuthProviderOptions = {}): AuthProvider {
  const now = options.now ?? Date.now;
  const deliveryFails = options.deliveryFails ?? (() => false);
  const users = new Map<string, LocalUser>();
  const sessionsByIdToken = new Map<string, LocalSession>();
  const refreshTokens = new Map<string, LocalRefresh>();

  const normalize = (email: string) => email.trim().toLowerCase();

  const issue = (user: LocalUser, refreshToken?: string): AuthTokens => {
    const idToken = `local-id-${randomUUID()}`;
    const accessToken = `local-at-${randomUUID()}`;
    let refresh = refreshToken;
    if (refresh === undefined) {
      refresh = `local-rt-${randomUUID()}`;
      refreshTokens.set(refresh, { userId: user.id, expiresAt: now() + REFRESH_TOKEN_TTL_MS });
    }
    sessionsByIdToken.set(idToken, {
      userId: user.id,
      accessToken,
      refreshToken: refresh,
      idExpiresAt: now() + ID_TOKEN_TTL_MS,
    });
    return { idToken, accessToken, refreshToken: refresh };
  };

  const userById = (id: string) => [...users.values()].find((u) => u.id === id);

  return {
    async signUp({ email, password }) {
      if (!checkPasswordPolicy(password)) return fail('invalid_password');
      const key = normalize(email);
      if (!users.has(key)) {
        users.set(key, {
          id: randomUUID(),
          email: key,
          password,
          confirmed: false,
          failedAttempts: 0,
          lockedUntil: 0,
          resetPending: false,
        });
      }
      return deliveryFails() ? fail('delivery_failed') : ok(undefined);
    },

    async confirmSignUp({ email, code }) {
      const user = users.get(normalize(email));
      if (user === undefined || code !== LOCAL_CODE) return fail('code_invalid');
      user.confirmed = true;
      return ok(undefined);
    },

    async resendConfirmation({ email }) {
      const user = users.get(normalize(email));
      if (user !== undefined && !user.confirmed && deliveryFails()) return fail('delivery_failed');
      return ok(undefined);
    },

    async signIn({ email, password }): Promise<AuthResult<AuthTokens>> {
      const user = users.get(normalize(email));
      if (user === undefined) return fail('invalid_credentials');
      if (user.lockedUntil > now()) return fail('locked_out');
      if (user.password !== password) {
        user.failedAttempts += 1;
        if (user.failedAttempts >= MAX_FAILED_ATTEMPTS) {
          user.failedAttempts = 0;
          user.lockedUntil = now() + LOCK_MS;
        }
        return fail('invalid_credentials');
      }
      if (!user.confirmed) return fail('unconfirmed');
      user.failedAttempts = 0;
      return ok(issue(user));
    },

    async forgotPassword({ email }) {
      const user = users.get(normalize(email));
      if (user === undefined || !user.confirmed) return ok(undefined);
      if (deliveryFails()) return fail('delivery_failed');
      user.resetPending = true;
      return ok(undefined);
    },

    async confirmForgotPassword({ email, code, newPassword }) {
      const user = users.get(normalize(email));
      if (user === undefined || !user.resetPending || code !== LOCAL_CODE) {
        return fail('code_invalid');
      }
      if (!checkPasswordPolicy(newPassword)) return fail('invalid_password');
      user.password = newPassword;
      user.resetPending = false;
      user.failedAttempts = 0;
      user.lockedUntil = 0;
      return ok(undefined);
    },

    async startGoogleLogin({ state }) {
      const query = new URLSearchParams({ code: LOCAL_GOOGLE_CODE, state });
      return ok({ redirectUrl: `/auth/callback?${query.toString()}` });
    },

    async completeGoogleLogin({ code }) {
      if (code !== LOCAL_GOOGLE_CODE) return fail('google_denied');
      let user = users.get(LOCAL_GOOGLE_EMAIL);
      if (user === undefined) {
        user = {
          id: randomUUID(),
          email: LOCAL_GOOGLE_EMAIL,
          password: randomUUID(),
          confirmed: true,
          failedAttempts: 0,
          lockedUntil: 0,
          resetPending: false,
        };
        users.set(LOCAL_GOOGLE_EMAIL, user);
      }
      return ok(issue(user));
    },

    async verifySession(tokens): Promise<SessionCheck> {
      const session = sessionsByIdToken.get(tokens.idToken);
      if (session === undefined || session.accessToken !== tokens.accessToken) {
        return { kind: 'invalid' };
      }
      const user = userById(session.userId);
      if (user === undefined || !refreshTokens.has(session.refreshToken))
        return { kind: 'invalid' };
      if (session.idExpiresAt <= now()) return { kind: 'expired' };
      return { kind: 'ok', user: { id: user.id, email: user.email } };
    },

    async refresh({ refreshToken }) {
      const entry = refreshTokens.get(refreshToken);
      if (entry === undefined || entry.expiresAt <= now()) return fail('invalid_credentials');
      const user = userById(entry.userId);
      if (user === undefined) return fail('invalid_credentials');
      return ok(issue(user, refreshToken));
    },

    async signOut({ accessToken }) {
      for (const [idToken, session] of sessionsByIdToken) {
        if (session.accessToken !== accessToken) continue;
        refreshTokens.delete(session.refreshToken);
        sessionsByIdToken.delete(idToken);
      }
    },
  };
}
