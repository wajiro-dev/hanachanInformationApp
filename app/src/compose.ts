import type { Hono } from 'hono';
import type { Logger } from 'pino';
import { createApp } from './app.js';
import { createAuth } from './auth/index.js';
import { createChat } from './chatbot/index.js';
import type { AppConfig } from './config/schema.js';
import { createFeed } from './feed/index.js';
import type { AppEnv } from './http/feature-module.js';
import { createNotification } from './notification/index.js';
import { createServiceRegistry, type ServiceRegistry } from './services/registry.js';

export interface ComposeOptions {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly services?: ServiceRegistry;
}

/**
 * 認証 → 通知 → 情報一覧 → AIチャットの順でモジュールを組み立てる。
 * 通知の初回登録を feed の画面より先に適用するため。チャットは認証ゲートの内側に置く。
 */
export function composeApp({
  config,
  logger,
  services = createServiceRegistry({ config, logger }),
}: ComposeOptions): Hono<AppEnv> {
  const auth = createAuth({ config, logger, services });
  const notification = createNotification({ logger });
  const feed = createFeed({ logger });
  const chat = createChat({ logger });
  return createApp({
    config,
    logger,
    services,
    gate: auth.gate,
    modules: [auth.module, notification.module, feed.module, chat.module],
  });
}
