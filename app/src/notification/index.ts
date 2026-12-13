import type { Logger } from 'pino';
import type { FeatureModule } from '../http/feature-module.js';
import { createNotificationModule } from './routes.js';

export { createNotificationModule } from './routes.js';

export interface NotificationOptions {
  readonly logger: Logger;
}

export interface Notification {
  readonly module: FeatureModule;
}

export function createNotification({ logger }: NotificationOptions): Notification {
  return { module: createNotificationModule({ logger }) };
}
