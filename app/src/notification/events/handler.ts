import type { Logger } from 'pino';
import { z } from 'zod';
import { createLogger } from '../../logging/logger.js';
import { createDynamoDocumentClient, createDynamoNotificationStore } from '../dynamo-store.js';
import { createSubscribersService, type SubscribersService } from '../subscribers.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface SesDeliveryEvent {
  readonly id?: string;
  readonly 'detail-type'?: string;
  readonly detail?: {
    readonly mail?: { readonly tags?: Readonly<Record<string, unknown>> };
    readonly bounce?: { readonly bounceType?: string };
  };
}

export interface DeliveryEventsDeps {
  readonly subscribers: Pick<SubscribersService, 'applyBlock'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly now: () => Date;
}

/** SES のイベントではタグの値が文字列の配列で届くことがあるため、文字列でも配列でも読む。 */
function readUserId(event: SesDeliveryEvent): string | undefined {
  const raw = event.detail?.mail?.tags?.userId;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export async function handleDeliveryEvent(
  event: SesDeliveryEvent,
  deps: DeliveryEventsDeps,
): Promise<void> {
  const type = event['detail-type'];
  const blocking =
    type === 'Email Complaint Received' ||
    (type === 'Email Bounced' && event.detail?.bounce?.bounceType === 'Permanent');
  if (!blocking) return;
  const userId = readUserId(event);
  if (userId === undefined) {
    deps.logger.warn(
      { event: 'notification.deliverability.unreadable', sesEventId: event.id },
      'could not read the user tag from the delivery event',
    );
    return;
  }
  await deps.subscribers.applyBlock(userId, deps.now());
  deps.logger.info(
    { event: 'notification.deliverability.blocked', userId, eventType: type },
    'subscriber marked as blocked',
  );
}

const envSchema = z.object({
  NOTIFICATION_TABLE_NAME: z.string().trim().min(1),
  AWS_REGION: z.string().trim().min(1),
});

export function createHandler(options: {
  readonly env: Env;
  readonly buildDeps?: (env: { tableName: string; region: string }) => DeliveryEventsDeps;
}): (event: SesDeliveryEvent) => Promise<void> {
  const build =
    options.buildDeps ??
    ((env) => ({
      subscribers: createSubscribersService(
        createDynamoNotificationStore(createDynamoDocumentClient(env.region), env.tableName),
      ),
      logger: createLogger({ stage: 'prod', connectionMode: 'aws', logLevel: 'info' }),
      now: () => new Date(),
    }));
  return async (event) => {
    const parsed = envSchema.safeParse(options.env);
    if (!parsed.success) {
      const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
      throw new Error(`Invalid delivery events environment: ${names.join(', ')}`);
    }
    await handleDeliveryEvent(
      event,
      build({ tableName: parsed.data.NOTIFICATION_TABLE_NAME, region: parsed.data.AWS_REGION }),
    );
  };
}

export const handler = async (event: SesDeliveryEvent): Promise<void> =>
  createHandler({ env: process.env })(event);
