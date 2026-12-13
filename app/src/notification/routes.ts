import type { Context, MiddlewareHandler } from 'hono';
import type { Logger } from 'pino';
import { getCurrentUser } from '../auth/index.js';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import { secretProviderDefinition } from '../services/secrets.js';
import { NOTIFICATION_CLIENT_SCRIPT_SOURCE } from './client-script.js';
import { notificationStoreDefinition } from './store.js';
import { createSubscribersService } from './subscribers.js';
import { createUnsubscribeTokens } from './unsubscribe-token.js';
import { renderSettingsPage } from './views/settings-page.js';
import {
  renderUnsubscribeConfirmPage,
  renderUnsubscribeInvalidPage,
} from './views/unsubscribe-page.js';

export const WELCOME_PATH = '/notifications?welcome=1';
const SKIPPED_PREFIXES: readonly string[] = ['/auth/'];
const SKIPPED_PATHS: readonly string[] = ['/healthz', '/unsubscribe', '/notifications/client.js'];
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const MAX_TOKEN_LENGTH = 512;

export interface NotificationModuleOptions {
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly now?: () => Date;
}

type Fields = Readonly<Record<string, unknown>>;

async function readFields(c: Context<AppEnv>): Promise<Fields> {
  try {
    const body: unknown = await c.req.json();
    return typeof body === 'object' && body !== null ? (body as Fields) : {};
  } catch {
    return {};
  }
}

/** クロスサイトのフォーム送信を拒否する。JSON と本文の SHA-256 ヘッダーが無ければ 403。 */
const requireJsonWithDigest: MiddlewareHandler<AppEnv> = async (c, next) => {
  const contentType = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  const digest = c.req.header('x-amz-content-sha256') ?? '';
  if (contentType !== 'application/json' || !SHA256_HEX.test(digest)) {
    return c.json(
      {
        ok: false,
        error: { kind: 'forbidden', message: 'リクエストを受け付けられませんでした。' },
      },
      403,
    );
  }
  await next();
};

const saveFailure = (c: Context<AppEnv>) =>
  c.json(
    {
      ok: false,
      error: {
        kind: 'save_failed',
        message: '保存できませんでした。時間をおいてもう一度お試しください。',
      },
    },
    500,
  );

function isPageRequest(c: Context<AppEnv>): boolean {
  const path = c.req.path;
  return (
    c.req.method === 'GET' &&
    (c.req.header('accept') ?? '').includes('text/html') &&
    !SKIPPED_PATHS.includes(path) &&
    !SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

export function createNotificationModule(options: NotificationModuleOptions): FeatureModule {
  const { logger } = options;
  const now = options.now ?? (() => new Date());

  return {
    name: 'notification',
    register(app, services) {
      const subscribers = createSubscribersService(services.resolve(notificationStoreDefinition));
      const tokens = createUnsubscribeTokens(services.resolve(secretProviderDefinition));

      app.use('*', async (c, next) => {
        const user = c.get('user');
        if (user === undefined || !isPageRequest(c)) return next();
        try {
          const { created } = await subscribers.ensureSubscriber(user, now());
          if (created) {
            logger.info(
              { event: 'notification.subscriber.created', userId: user.id },
              'subscriber registered',
            );
            const alreadyThere = c.req.path === '/notifications' && c.req.query('welcome') === '1';
            if (!alreadyThere) return c.redirect(WELCOME_PATH, 302);
          }
        } catch (error) {
          logger.warn(
            { event: 'notification.subscriber.ensure_failed', userId: user.id, err: error },
            'could not register subscriber; continuing',
          );
        }
        return next();
      });

      app.get('/notifications', async (c) => {
        const user = getCurrentUser(c);
        let subscriber;
        try {
          subscriber = await subscribers.get(user.id);
        } catch (error) {
          logger.warn({ userId: user.id, err: error }, 'could not read subscriber');
        }
        c.header('cache-control', 'no-store');
        return c.html(
          renderSettingsPage({ user, subscriber, welcome: c.req.query('welcome') === '1' }),
        );
      });

      app.get('/notifications/client.js', (c) =>
        c.body(NOTIFICATION_CLIENT_SCRIPT_SOURCE, 200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
        }),
      );

      app.post('/notifications/settings', requireJsonWithDigest, async (c) => {
        const user = getCurrentUser(c);
        const { enabled } = await readFields(c);
        if (typeof enabled !== 'boolean') {
          return c.json(
            {
              ok: false,
              error: { kind: 'invalid_input', message: '設定の形式が正しくありません。' },
            },
            400,
          );
        }
        try {
          let saved = await subscribers.setEnabled(user.id, enabled, now());
          if (saved === undefined) {
            await subscribers.ensureSubscriber(user, now());
            saved = await subscribers.setEnabled(user.id, enabled, now());
          }
          if (saved === undefined) return saveFailure(c);
          logger.info(
            { event: 'notification.settings.changed', userId: user.id, enabled },
            'notification setting changed',
          );
          return c.json({ ok: true, enabled: saved.enabled });
        } catch (error) {
          logger.warn({ userId: user.id, err: error }, 'could not save notification setting');
          return saveFailure(c);
        }
      });

      const noStore = (c: Context<AppEnv>) => {
        c.header('cache-control', 'no-store');
        c.header('x-robots-tag', 'noindex, nofollow');
      };

      app.get('/unsubscribe', async (c) => {
        noStore(c);
        const token = c.req.query('token') ?? '';
        const verified =
          token === '' || token.length > MAX_TOKEN_LENGTH ? undefined : await tokens.verify(token);
        return c.html(
          verified === undefined
            ? renderUnsubscribeInvalidPage()
            : renderUnsubscribeConfirmPage(token),
        );
      });

      app.post('/unsubscribe', requireJsonWithDigest, async (c) => {
        noStore(c);
        const { token } = await readFields(c);
        const verified =
          typeof token === 'string' && token.length <= MAX_TOKEN_LENGTH
            ? await tokens.verify(token)
            : undefined;
        if (verified === undefined) {
          return c.json(
            { ok: false, error: { kind: 'invalid_token', message: 'リンクが無効です。' } },
            400,
          );
        }
        try {
          await subscribers.setEnabled(verified.userId, false, now());
          logger.info(
            { event: 'notification.unsubscribe', userId: verified.userId },
            'unsubscribed by link',
          );
          return c.json({ ok: true });
        } catch (error) {
          logger.warn({ userId: verified.userId, err: error }, 'could not unsubscribe');
          return saveFailure(c);
        }
      });
    },
  };
}
