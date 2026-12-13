import { SSMClient } from '@aws-sdk/client-ssm';
import { z } from 'zod';
import { createFeedReader } from '../../feed/index.js';
import { createLogger } from '../../logging/logger.js';
import { DEFAULT_SEND_INTERVAL_MS } from '../policy.js';
import { createDynamoDocumentClient, createDynamoNotificationStore } from '../dynamo-store.js';
import { createUnsubscribeTokens } from '../unsubscribe-token.js';
import { createFlagReaders } from './flags.js';
import { createSesClient, createSesMailer } from './mailer.js';
import { runNotification, type RunDeps, type RunSummary } from './run-notification.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface DetectorEnv {
  readonly feedTableName: string;
  readonly notificationTableName: string;
  readonly secretsPrefix: string;
  readonly fromAddress: string;
  readonly configurationSet: string;
  readonly siteBaseUrl: string;
  readonly sendIntervalMs: number;
  readonly region: string;
}

const required = z.string().trim().min(1);

const envSchema = z.object({
  FEED_TABLE_NAME: required,
  NOTIFICATION_TABLE_NAME: required,
  SECRETS_PARAMETER_PREFIX: required,
  SES_FROM_EMAIL: required,
  SES_CONFIGURATION_SET: required,
  SITE_BASE_URL: required.refine((value) => URL.canParse(value), 'must be a URL'),
  SEND_INTERVAL_MS: z.coerce.number().int().min(0).max(60_000),
  AWS_REGION: required,
});

/** 検証に失敗したら、不正な変数名を含む Error を投げる。 */
export function parseDetectorEnv(env: Env): DetectorEnv {
  const interval = env.SEND_INTERVAL_MS?.trim();
  const parsed = envSchema.safeParse({
    FEED_TABLE_NAME: env.FEED_TABLE_NAME,
    NOTIFICATION_TABLE_NAME: env.NOTIFICATION_TABLE_NAME,
    SECRETS_PARAMETER_PREFIX: env.SECRETS_PARAMETER_PREFIX,
    SES_FROM_EMAIL: env.SES_FROM_EMAIL,
    SES_CONFIGURATION_SET: env.SES_CONFIGURATION_SET,
    SITE_BASE_URL: env.SITE_BASE_URL,
    SEND_INTERVAL_MS:
      interval === undefined || interval === '' ? String(DEFAULT_SEND_INTERVAL_MS) : interval,
    AWS_REGION: env.AWS_REGION,
  });
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid notification detector environment: ${names.join(', ')}`);
  }
  const value = parsed.data;
  return {
    feedTableName: value.FEED_TABLE_NAME,
    notificationTableName: value.NOTIFICATION_TABLE_NAME,
    secretsPrefix: value.SECRETS_PARAMETER_PREFIX,
    fromAddress: value.SES_FROM_EMAIL,
    configurationSet: value.SES_CONFIGURATION_SET,
    siteBaseUrl: value.SITE_BASE_URL,
    sendIntervalMs: value.SEND_INTERVAL_MS,
    region: value.AWS_REGION,
  };
}

export interface LambdaContextLike {
  readonly getRemainingTimeInMillis?: () => number;
}

export function buildDeps(env: DetectorEnv, context?: LambdaContextLike): RunDeps {
  const remaining = context?.getRemainingTimeInMillis;
  return {
    flags: createFlagReaders(new SSMClient({ region: env.region }), env.secretsPrefix),
    reader: createFeedReader(env.region, env.feedTableName),
    store: createDynamoNotificationStore(
      createDynamoDocumentClient(env.region),
      env.notificationTableName,
    ),
    mailer: createSesMailer({
      client: createSesClient(env.region),
      fromAddress: env.fromAddress,
      configurationSet: env.configurationSet,
    }),
    createTokens: (secret) => createUnsubscribeTokens({ getSecret: () => Promise.resolve(secret) }),
    siteBaseUrl: env.siteBaseUrl,
    sendIntervalMs: env.sendIntervalMs,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
    logger: createLogger({ stage: 'prod', connectionMode: 'aws', logLevel: 'info' }),
    ...(remaining === undefined ? {} : { remainingMs: () => remaining.call(context) }),
  };
}

export interface HandlerOptions {
  readonly env: Env;
  readonly run?: (deps: RunDeps) => Promise<RunSummary>;
  readonly buildDeps?: (env: DetectorEnv, context?: LambdaContextLike) => RunDeps;
}

/** import 時には何も評価しない。呼び出しごとに環境変数を検証する。 */
export function createHandler(
  options: HandlerOptions,
): (event?: unknown, context?: LambdaContextLike) => Promise<void> {
  const run = options.run ?? runNotification;
  const build = options.buildDeps ?? buildDeps;
  return async (_event, context) => {
    const env = parseDetectorEnv(options.env);
    await run(build(env, context));
  };
}

export const handler = async (event?: unknown, context?: LambdaContextLike): Promise<void> =>
  createHandler({ env: process.env })(event, context);
