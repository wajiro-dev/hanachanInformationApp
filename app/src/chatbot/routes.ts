import type { Context } from 'hono';
import type { Logger } from 'pino';
import { getCurrentUser } from '../auth/index.js';
import { feedStoreDefinition } from '../feed/reader.js';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import { CHAT_CLIENT_SCRIPT_SOURCE } from './client-script.js';
import { encodeEventStream } from './events.js';
import { usageLimiterDefinition } from './limiter.js';
import { modelGatewayDefinition } from './model-gateway.js';
import { checkPostHeaders } from './request-guard.js';
import { createChatService } from './service.js';
import { chatSettingsDefinition } from './settings.js';
import { DEFAULT_CHAT_LIMITS } from './types.js';
import type { ChatRejection } from './types.js';
import { CHAT_CLIENT_SCRIPT_PATH, CHAT_MESSAGES_PATH, renderChatPage } from './views/chat-page.js';

export const CHAT_PAGE_PATH = '/chat';

export interface ChatModuleOptions {
  readonly logger: Pick<Logger, 'info'>;
  readonly now?: () => Date;
}

const REJECTION_STATUS = { forbidden: 403 } as const;

function rejectionJson(
  c: Context<AppEnv>,
  rejection: ChatRejection,
  status: 400 | 403 | 429 | 503,
) {
  c.header('cache-control', 'no-store');
  const retry = rejection.error.retryAfterSeconds;
  if (status === 429 && retry !== undefined) c.header('retry-after', String(Math.ceil(retry)));
  return c.json(rejection, status);
}

async function readBody(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

export function createChatModule(options: ChatModuleOptions): FeatureModule {
  const now = options.now ?? (() => new Date());
  return {
    name: 'chatbot',
    register(app, services) {
      const settings = services.resolve(chatSettingsDefinition);
      const service = createChatService({
        settings,
        limiter: services.resolve(usageLimiterDefinition),
        feed: services.resolve(feedStoreDefinition),
        gateway: services.resolve(modelGatewayDefinition),
        logger: options.logger,
        now,
      });

      app.get(CHAT_PAGE_PATH, async (c) => {
        let enabled = false;
        let maxQuestionChars = DEFAULT_CHAT_LIMITS.maxQuestionChars;
        try {
          const current = await settings.read();
          enabled = current.enabled;
          maxQuestionChars = current.limits.maxQuestionChars;
        } catch {
          // 設定を読めないときは無効として表示する。
        }
        c.header('cache-control', 'no-store');
        return c.html(renderChatPage({ user: c.get('user'), enabled, maxQuestionChars }));
      });

      app.get(CHAT_CLIENT_SCRIPT_PATH, (c) =>
        c.body(CHAT_CLIENT_SCRIPT_SOURCE, 200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
        }),
      );

      app.post(CHAT_MESSAGES_PATH, async (c) => {
        const headerRejection = checkPostHeaders({
          contentType: c.req.header('content-type'),
          digest: c.req.header('x-amz-content-sha256'),
        });
        if (headerRejection !== undefined) {
          return rejectionJson(c, headerRejection, REJECTION_STATUS.forbidden);
        }
        const user = getCurrentUser(c);
        const body = await readBody(c);
        const outcome = await service.handle({
          userId: user.id,
          body,
          signal: c.req.raw.signal,
        });
        if (outcome.kind === 'rejected') {
          return rejectionJson(c, outcome.rejection, outcome.status);
        }
        return c.body(encodeEventStream(outcome.events), 200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
        });
      });
    },
  };
}
