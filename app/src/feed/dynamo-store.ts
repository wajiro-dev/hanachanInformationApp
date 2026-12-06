import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { RETENTION_DAYS } from './policy.js';
import type { FeedReader, FeedWriter } from './reader.js';
import type {
  AutoFetchMode,
  FeedItem,
  FeedSnapshot,
  FetchStatus,
  ParsedItem,
  SourceKind,
  SourceState,
} from './types.js';

const PK = 'FEED#official';
const ITEM_PREFIX = 'ITEM#';
const GATE_SK = 'META#gate';
const SOURCES: readonly SourceKind[] = ['news', 'schedule'];
const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60;

type Row = Record<string, unknown>;

export interface DynamoFeedStore {
  readonly reader: FeedReader;
  readonly writer: FeedWriter;
}

export function createDynamoDocumentClient(region: string): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

function neverState(source: SourceKind): SourceState {
  return {
    source,
    status: 'never',
    lastAttemptAt: undefined,
    lastSuccessAt: undefined,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function toItem(row: Row): FeedItem | undefined {
  const url = str(row.sk)?.slice(ITEM_PREFIX.length);
  const title = str(row.title);
  const date = str(row.date);
  const category = str(row.category);
  const source = row.source;
  const firstSeenAt = str(row.firstSeenAt);
  const lastSeenAt = str(row.lastSeenAt);
  if (
    url === undefined ||
    title === undefined ||
    date === undefined ||
    category === undefined ||
    (source !== 'news' && source !== 'schedule') ||
    firstSeenAt === undefined ||
    lastSeenAt === undefined
  )
    return undefined;
  return { url, title, date, category, source, firstSeenAt, lastSeenAt };
}

function toSourceState(source: SourceKind, row: Row): SourceState {
  return {
    source,
    status: (str(row.status) as FetchStatus | undefined) ?? 'never',
    lastAttemptAt: str(row.lastAttemptAt),
    lastSuccessAt: str(row.lastSuccessAt),
    consecutiveFailures: typeof row.consecutiveFailures === 'number' ? row.consecutiveFailures : 0,
    nextAttemptAt: str(row.nextAttemptAt),
  };
}

export function createDynamoFeedStore(
  client: DynamoDBDocumentClient,
  tableName: string,
): DynamoFeedStore {
  /** pk の Query を全ページ辿って全行を返す。 */
  async function queryAll(): Promise<readonly Row[]> {
    const rows: Row[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const result = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': PK },
          ExclusiveStartKey: startKey,
        }),
      );
      rows.push(...((result.Items ?? []) as Row[]));
      startKey = result.LastEvaluatedKey;
    } while (startKey !== undefined);
    return rows;
  }

  function sourcesFrom(rows: readonly Row[]): readonly SourceState[] {
    return SOURCES.map((source) => {
      const row = rows.find((candidate) => candidate.sk === `META#${source}`);
      return row === undefined ? neverState(source) : toSourceState(source, row);
    });
  }

  const reader: FeedReader = {
    async readSnapshot(now: Date): Promise<FeedSnapshot> {
      const rows = await queryAll();
      const nowSeconds = Math.floor(now.getTime() / 1000);
      const items: FeedItem[] = [];
      for (const row of rows) {
        if (!str(row.sk)?.startsWith(ITEM_PREFIX)) continue;
        // TTL の削除遅延への対策として、期限切れは読み取り時にも除外する
        if (typeof row.expiresAt === 'number' && row.expiresAt <= nowSeconds) continue;
        const item = toItem(row);
        if (item !== undefined) items.push(item);
      }
      const gate = rows.find((row) => row.sk === GATE_SK);
      const mode = gate?.mode;
      return {
        mode: mode === 'enabled' || mode === 'disabled' ? mode : undefined,
        items,
        sources: sourcesFrom(rows),
      };
    },
  };

  const writer: FeedWriter = {
    async readSources(): Promise<readonly SourceState[]> {
      return sourcesFrom(await queryAll());
    },
    async putGate(mode: AutoFetchMode, checkedAt: Date): Promise<void> {
      // 期限(expiresAt)は付けない
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { pk: PK, sk: GATE_SK, mode, checkedAt: checkedAt.toISOString() },
        }),
      );
    },
    async upsertItems(
      source: SourceKind,
      items: readonly ParsedItem[],
      seenAt: Date,
    ): Promise<void> {
      const seen = seenAt.toISOString();
      const expiresAt = Math.floor(seenAt.getTime() / 1000) + RETENTION_SECONDS;
      for (const item of items) {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: PK, sk: `${ITEM_PREFIX}${item.url}` },
            UpdateExpression:
              'SET #title = :title, #date = :date, #category = :category, #source = :source, ' +
              '#firstSeenAt = if_not_exists(#firstSeenAt, :seen), #lastSeenAt = :seen, ' +
              '#expiresAt = :expiresAt',
            ExpressionAttributeNames: {
              '#title': 'title',
              '#date': 'date',
              '#category': 'category',
              '#source': 'source',
              '#firstSeenAt': 'firstSeenAt',
              '#lastSeenAt': 'lastSeenAt',
              '#expiresAt': 'expiresAt',
            },
            ExpressionAttributeValues: {
              ':title': item.title,
              ':date': item.date,
              ':category': item.category,
              ':source': source,
              ':seen': seen,
              ':expiresAt': expiresAt,
            },
          }),
        );
      }
    },
    async putSourceState(state: SourceState): Promise<void> {
      // 期限(expiresAt)は付けない
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            pk: PK,
            sk: `META#${state.source}`,
            status: state.status,
            lastAttemptAt: state.lastAttemptAt,
            lastSuccessAt: state.lastSuccessAt,
            consecutiveFailures: state.consecutiveFailures,
            nextAttemptAt: state.nextAttemptAt,
          },
        }),
      );
    },
  };

  return { reader, writer };
}
