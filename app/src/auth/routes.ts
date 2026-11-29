import type { Context } from 'hono';
import type { Logger } from 'pino';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import { CLIENT_SCRIPT_SOURCE } from './client-script.js';
import { CONFIRMED_NOTICE, RESET_NOTICE, isAuthErrorKind, messageFor } from './messages.js';
import { authProviderDefinition } from './provider.js';
import type { SessionCookieOptions } from './session.js';
import { renderConfirmPage } from './views/confirm-page.js';
import { renderForgotPage } from './views/forgot-page.js';
import { renderLoginPage } from './views/login-page.js';
import { renderPrivacyPage } from './views/privacy-page.js';
import { renderResetPage } from './views/reset-page.js';
import { renderSignupPage } from './views/signup-page.js';

export const FIRST_PAGE = '/';

export interface AuthModuleOptions {
  readonly cookies: SessionCookieOptions;
  readonly allowedOrigin: (c: Context<AppEnv>) => Promise<string>;
  readonly logger: Logger;
}

export function createAuthModule(options: AuthModuleOptions): FeatureModule {
  void options;
  return {
    name: 'auth',
    register(app, services) {
      void services.resolve(authProviderDefinition);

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
        guestPage((c) => renderConfirmPage({ email: c.req.query('email') })),
      );
      app.get(
        '/forgot-password',
        guestPage(() => renderForgotPage()),
      );
      app.get(
        '/reset-password',
        guestPage((c) => renderResetPage({ email: c.req.query('email') })),
      );
      app.get('/privacy', (c) => c.html(renderPrivacyPage()));
      app.get('/auth/assets/client.js', (c) =>
        c.body(CLIENT_SCRIPT_SOURCE, 200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
        }),
      );
    },
  };
}
