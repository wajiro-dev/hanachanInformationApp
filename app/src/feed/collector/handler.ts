import { SSMClient } from '@aws-sdk/client-ssm';
import { z } from 'zod';
import { createLogger } from '../../logging/logger.js';
import { createDynamoDocumentClient, createDynamoFeedStore } from '../dynamo-store.js';
import { createFlagReaders } from './flags.js';
import { createHttpFetcher } from './http-fetcher.js';
import { createNewsAdapter } from './news-adapter.js';
import { runCollection, type CollectionDeps } from './run-collection.js';
import { createScheduleAdapter } from './schedule-adapter.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface CollectorEnv {
  readonly tableName: string;
  readonly secretsPrefix: string;
  readonly intervalHours: number;
  readonly region: string;
}

const envSchema = z.object({
  FEED_TABLE_NAME: z.string().trim().min(1),
  SECRETS_PARAMETER_PREFIX: z.string().trim().min(1),
  FEED_INTERVAL_HOURS: z.coerce.number().int().min(6).max(24),
  AWS_REGION: z.string().trim().min(1),
});

/** 検証に失敗したら、不正な変数名を含む Error を投げる。 */
export function parseCollectorEnv(env: Env): CollectorEnv {
  const parsed = envSchema.safeParse({
    FEED_TABLE_NAME: env.FEED_TABLE_NAME,
    SECRETS_PARAMETER_PREFIX: env.SECRETS_PARAMETER_PREFIX,
    // z.coerce は空文字を 0 にするため、未指定・空は事前に弾く(0 は範囲外で不正になる)
    FEED_INTERVAL_HOURS:
      env.FEED_INTERVAL_HOURS?.trim() === '' ? undefined : env.FEED_INTERVAL_HOURS,
    AWS_REGION: env.AWS_REGION,
  });
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid collector environment: ${names.join(', ')}`);
  }
  const value = parsed.data;
  return {
    tableName: value.FEED_TABLE_NAME,
    secretsPrefix: value.SECRETS_PARAMETER_PREFIX,
    intervalHours: value.FEED_INTERVAL_HOURS,
    region: value.AWS_REGION,
  };
}

export function buildDeps(env: CollectorEnv): CollectionDeps {
  const store = createDynamoFeedStore(createDynamoDocumentClient(env.region), env.tableName);
  const flags = createFlagReaders(new SSMClient({ region: env.region }), env.secretsPrefix);
  return {
    now: () => new Date(),
    writer: store.writer,
    createFetcher: (contact) => createHttpFetcher({ contact }),
    readAutoFetchMode: flags.readAutoFetchMode,
    readContact: flags.readContact,
    adapters: [createNewsAdapter(), createScheduleAdapter()],
    logger: createLogger({ stage: 'prod', connectionMode: 'aws', logLevel: 'info' }),
  };
}

export interface HandlerOptions {
  readonly env: Env;
  readonly run?: (deps: CollectionDeps) => Promise<void>;
  readonly buildDeps?: (env: CollectorEnv) => CollectionDeps;
}

/** import 時には何も評価しない。呼び出しごとに環境変数を検証する。 */
export function createHandler(options: HandlerOptions): () => Promise<void> {
  const run = options.run ?? runCollection;
  const build = options.buildDeps ?? buildDeps;
  return async () => {
    const env = parseCollectorEnv(options.env);
    await run(build(env));
  };
}

export const handler = async (): Promise<void> => createHandler({ env: process.env })();
