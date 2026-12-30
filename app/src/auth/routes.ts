import type { Context, Handler } from 'hono';
import type { Logger } from 'pino';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import { CLIENT_SCRIPT_SOURCE } from './client-script.js';
import {
  CONFIRMED_NOTICE,
  RESET_NOTICE,
  isAuthErrorKind,
  messageFor,
  statusFor,
} from './messages.js';
import { checkPasswordPolicy } from './password-policy.js';
import { authProviderDefinition } from './provider.js';
import { beginOAuth, consumeOAuth } from './oauth-state.js';
import { createSameOriginGuard } from './same-origin.js';
import {
  clearPendingEmail,
  clearTokens,
  readPendingEmail,
  readTokens,
  writePendingEmail,
  writeTokens,
  type SessionCookieOptions,
} from './session.js';
import type { AuthErrorKind } from './types.js';
import { renderConfirmPage } from './views/confirm-page.js';
import { renderForgotPage } from './views/forgot-page.js';
import { renderLoginPage } from './views/login-page.js';
import { renderPrivacyPage } from './views/privacy-page.js';
import { renderResetPage } from './views/reset-page.js';
import { renderSignupPage } from './views/signup-page.js';

export const FIRST_PAGE = '/';
const LOGIN_PAGE = '/login';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_SECRET_LENGTH = 256;
const MAX_CODE_LENGTH = 16;

type Fields = Readonly<Record<string, unknown>>;

async function readFields(c: Context<AppEnv>): Promise<Fields> {
  try {
    const body: unknown = await c.req.json();
    return typeof body === 'object' && body !== null ? (body as Fields) : {};
  } catch {
    return {};
  }
}

function emailField(fields: Fields): string | undefined {
  const value = fields.email;
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email) ? email : undefined;
}

function codeField(fields: Fields, name = 'code'): string | undefined {
  const value = fields[name];
  if (typeof value !== 'string') return undefined;
  const code = value.trim();
  return code !== '' && code.length <= MAX_CODE_LENGTH ? code : undefined;
}

function secretField(fields: Fields, name: string): string | undefined {
  const value = fields[name];
  return typeof value === 'string' && value !== '' && value.length <= MAX_SECRET_LENGTH
    ? value
    : undefined;
}

const CONFIRM_PATH = '/signup/confirm';
const RESET_PATH = '/reset-password';

export interface AuthModuleOptions {
  readonly cookies: SessionCookieOptions;
  readonly allowedOrigin: (c: Context<AppEnv>) => Promise<string>;
  readonly logger: Logger;
}

export function createAuthModule(options: AuthModuleOptions): FeatureModule {
  const { cookies, logger } = options;
  const sameOrigin = createSameOriginGuard(options.allowedOrigin);

  return {
    name: 'auth',
    register(app, services) {
      const provider = services.resolve(authProviderDefinition);

      const record = (c: Context<AppEnv>, event: string, result: string) =>
        logger.info({ event, result, requestId: c.get('requestId') }, 'auth event');

      const failure = (c: Context<AppEnv>, event: string, kind: AuthErrorKind) => {
        record(c, event, kind);
        return c.json({ ok: false, error: { kind, message: messageFor(kind) } }, statusFor(kind));
      };

      const success = (c: Context<AppEnv>, event: string, body: { next?: string } = {}) => {
        record(c, event, 'ok');
        return c.json({ ok: true, ...body });
      };

      const post = (path: string, handler: Handler<AppEnv>) => app.post(path, sameOrigin, handler);

      const guestPage = (render: (c: Context<AppEnv>) => string) => (c: Context<AppEnv>) =>
        c.get('user') === undefined ? c.html(render(c)) : c.redirect(FIRST_PAGE, 302);

      app.get(
        '/login',
        guestPage((c) => {
          const kind = c.req.query('error');
          return renderLoginPage({
            error: isAuthErrorKind(kind) ? messageFor(kind) : undefined,
            notice:
              c.req.query('confirmed') === '1'
                ? CONFIRMED_NOTICE
                : c.req.query('reset') === '1'
                  ? RESET_NOTICE
                  : undefined,
          });
        }),
      );
      app.get(
        '/signup',
        guestPage(() => renderSignupPage()),
      );
      app.get(
        '/signup/confirm',
        guestPage((c) => renderConfirmPage({ email: readPendingEmail(c) })),
      );
      app.get(
        '/forgot-password',
        guestPage(() => renderForgotPage()),
      );
      app.get(
        '/reset-password',
        guestPage((c) => renderResetPage({ email: readPendingEmail(c) })),
      );
      app.get('/privacy', (c) => c.html(renderPrivacyPage()));
      app.get('/auth/assets/client.js', (c) =>
        c.body(CLIENT_SCRIPT_SOURCE, 200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
        }),
      );

      const backToLogin = (c: Context<AppEnv>, event: string, kind: AuthErrorKind) => {
        record(c, event, kind);
        return c.redirect(`${LOGIN_PAGE}?error=${kind}`, 302);
      };

      app.get('/auth/google', async (c) => {
        if (c.get('user') !== undefined) return c.redirect(FIRST_PAGE, 302);
        const { state, codeChallenge } = beginOAuth(c, cookies);
        const result = await provider.startGoogleLogin({ state, codeChallenge });
        if (!result.ok) return backToLogin(c, 'auth.google.start', result.error.kind);
        record(c, 'auth.google.start', 'ok');
        return c.redirect(result.value.redirectUrl, 302);
      });

      app.get('/auth/callback', async (c) => {
        const state = c.req.query('state') ?? '';
        const code = c.req.query('code');
        const pending = consumeOAuth(c, state);
        if (c.req.query('error') !== undefined) {
          const unverified = (c.req.query('error_description') ?? '').includes('PreSignUp failed');
          return backToLogin(
            c,
            'auth.google.callback',
            unverified ? 'google_email_unverified' : 'google_denied',
          );
        }
        if (pending === undefined || code === undefined || code === '') {
          return backToLogin(c, 'auth.google.callback', 'google_denied');
        }
        const result = await provider.completeGoogleLogin({
          code,
          codeVerifier: pending.codeVerifier,
        });
        if (!result.ok) return backToLogin(c, 'auth.google.callback', result.error.kind);
        writeTokens(c, result.value, cookies);
        record(c, 'auth.google.callback', 'ok');
        return c.redirect(FIRST_PAGE, 302);
      });

      post('/auth/signup', async (c) => {
        const fields = await readFields(c);
        const email = emailField(fields);
        const password = secretField(fields, 'password');
        if (email === undefined || password === undefined) {
          return failure(c, 'auth.signup', 'invalid_input');
        }
        if (!checkPasswordPolicy(password)) return failure(c, 'auth.signup', 'invalid_password');
        const result = await provider.signUp({ email, password });
        if (!result.ok) return failure(c, 'auth.signup', result.error.kind);
        writePendingEmail(c, email, cookies);
        return success(c, 'auth.signup', { next: CONFIRM_PATH });
      });

      post('/auth/confirm', async (c) => {
        const fields = await readFields(c);
        const email = emailField(fields);
        const code = codeField(fields);
        if (email === undefined || code === undefined) {
          return failure(c, 'auth.confirm', 'invalid_input');
        }
        const confirmed = await provider.confirmSignUp({ email, code });
        if (!confirmed.ok) return failure(c, 'auth.confirm', confirmed.error.kind);
        clearPendingEmail(c, cookies);
        const password = secretField(fields, 'password');
        if (password !== undefined) {
          const signedIn = await provider.signIn({ email, password });
          if (signedIn.ok) {
            writeTokens(c, signedIn.value, cookies);
            return success(c, 'auth.confirm', { next: FIRST_PAGE });
          }
        }
        return success(c, 'auth.confirm', { next: `${LOGIN_PAGE}?confirmed=1` });
      });

      post('/auth/resend', async (c) => {
        const email = emailField(await readFields(c));
        if (email === undefined) return failure(c, 'auth.resend', 'invalid_input');
        const result = await provider.resendConfirmation({ email });
        if (!result.ok) return failure(c, 'auth.resend', result.error.kind);
        return success(c, 'auth.resend');
      });

      post('/auth/login', async (c) => {
        const fields = await readFields(c);
        const email = emailField(fields);
        const password = secretField(fields, 'password');
        if (email === undefined || password === undefined) {
          return failure(c, 'auth.login', 'invalid_input');
        }
        const result = await provider.signIn({ email, password });
        if (!result.ok) return failure(c, 'auth.login', result.error.kind);
        writeTokens(c, result.value, cookies);
        return success(c, 'auth.login', { next: FIRST_PAGE });
      });

      post('/auth/forgot', async (c) => {
        const email = emailField(await readFields(c));
        if (email === undefined) return failure(c, 'auth.forgot', 'invalid_input');
        const result = await provider.forgotPassword({ email });
        if (!result.ok) return failure(c, 'auth.forgot', result.error.kind);
        writePendingEmail(c, email, cookies);
        return success(c, 'auth.forgot', { next: RESET_PATH });
      });

      post('/auth/reset', async (c) => {
        const fields = await readFields(c);
        const email = emailField(fields);
        const code = codeField(fields);
        const newPassword = secretField(fields, 'newPassword');
        if (email === undefined || code === undefined || newPassword === undefined) {
          return failure(c, 'auth.reset', 'invalid_input');
        }
        if (!checkPasswordPolicy(newPassword)) return failure(c, 'auth.reset', 'invalid_password');
        const result = await provider.confirmForgotPassword({ email, code, newPassword });
        if (!result.ok) return failure(c, 'auth.reset', result.error.kind);
        clearPendingEmail(c, cookies);
        return success(c, 'auth.reset', { next: `${LOGIN_PAGE}?reset=1` });
      });

      post('/auth/logout', async (c) => {
        const tokens = readTokens(c);
        if (tokens !== undefined) await provider.signOut({ accessToken: tokens.accessToken });
        clearTokens(c, cookies);
        return success(c, 'auth.logout', { next: LOGIN_PAGE });
      });
    },
  };
}
