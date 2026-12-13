import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { DELIVERY_RETENTION_DAYS, EVENT_RETENTION_DAYS } from './policy.js';
import type { DeliveryResult, NotificationStore } from './store.js';
import type {
  DeliverabilityState,
  Delivery,
  DeliveryStatus,
  EventState,
  NotificationEvent,
  NotificationSource,
  Subscriber,
} from './types.js';

type Row = Record<string, unknown>;

export const PENDING_INDEX = 'pending-index';
const SUBSCRIBER_PK = 'SUBSCRIBER';
const USER_PREFIX = 'USER#';
const EVENT_PREFIX = 'EVENT#';
const DELIVERY_PREFIX = 'DELIVERY#';
const BASELINE_PK = 'BASELINE';
const META_SK = 'META';
const PENDING_KEY = 'PENDING';
const ENABLED_NAME = { '#enabled': 'enabled' };
const DAY_SECONDS = 24 * 60 * 60;

export function createDynamoDocumentClient(region: string): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const epochSeconds = (date: Date, days: number): number =>
  Math.floor(date.getTime() / 1000) + days * DAY_SECONDS;

function isConditionFailure(error: unknown): boolean {
  return (
    error instanceof ConditionalCheckFailedException ||
    (error instanceof Error && error.name === 'ConditionalCheckFailedException')
  );
}

/** 条件付き書き込みが条件で拒否されたら false、それ以外の失敗は投げる。 */
async function attempt(operation: () => Promise<unknown>): Promise<boolean> {
  try {
    await operation();
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

function toSubscriber(row: Row | undefined): Subscriber | undefined {
  if (row === undefined) return undefined;
  const userId = str(row.sk)?.slice(USER_PREFIX.length);
  const email = str(row.email);
  const enabledSince = str(row.enabledSince);
  const updatedAt = str(row.updatedAt);
  if (
    userId === undefined ||
    email === undefined ||
    typeof row.enabled !== 'boolean' ||
    enabledSince === undefined ||
    updatedAt === undefined
  )
    return undefined;
  const deliverability: DeliverabilityState = row.deliverability === 'blocked' ? 'blocked' : 'ok';
  return { userId, email, enabled: row.enabled, enabledSince, deliverability, updatedAt };
}

function toEvent(row: Row): NotificationEvent | undefined {
  const eventId = str(row.pk)?.slice(EVENT_PREFIX.length);
  const url = str(row.url);
  const title = str(row.title);
  const date = str(row.date);
  const category = str(row.category);
  const firstSeenAt = str(row.firstSeenAt);
  const detectedAt = str(row.detectedAt);
  const state = str(row.state) as EventState | undefined;
  const source = row.source;
  if (
    eventId === undefined ||
    url === undefined ||
    title === undefined ||
    date === undefined ||
    category === undefined ||
    firstSeenAt === undefined ||
    detectedAt === undefined ||
    state === undefined ||
    (source !== 'news' && source !== 'schedule')
  )
    return undefined;
  return { eventId, url, title, date, category, source, firstSeenAt, detectedAt, state };
}

function toDelivery(row: Row): Delivery | undefined {
  const eventId = str(row.pk)?.slice(EVENT_PREFIX.length);
  const userId = str(row.sk)?.slice(DELIVERY_PREFIX.length);
  const status = str(row.status) as DeliveryStatus | undefined;
  if (eventId === undefined || userId === undefined || status === undefined) return undefined;
  return {
    eventId,
    userId,
    status,
    attempts: typeof row.attempts === 'number' ? row.attempts : 0,
    nextAttemptAt: str(row.nextAttemptAt),
    leaseUntil: str(row.leaseUntil),
  };
}

export function createDynamoNotificationStore(
  client: DynamoDBDocumentClient,
  tableName: string,
): NotificationStore {
  async function queryAll(
    input: Omit<ConstructorParameters<typeof QueryCommand>[0], 'TableName' | 'ExclusiveStartKey'>,
  ): Promise<readonly Row[]> {
    const rows: Row[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const result = await client.send(
        new QueryCommand({ ...input, TableName: tableName, ExclusiveStartKey: startKey }),
      );
      rows.push(...((result.Items ?? []) as Row[]));
      startKey = result.LastEvaluatedKey;
    } while (startKey !== undefined);
    return rows;
  }

  const subscriberKey = (userId: string) => ({ pk: SUBSCRIBER_PK, sk: `${USER_PREFIX}${userId}` });

  async function getSubscriber(userId: string): Promise<Subscriber | undefined> {
    const result = await client.send(
      new GetCommand({ TableName: tableName, Key: subscriberKey(userId) }),
    );
    return toSubscriber(result.Item as Row | undefined);
  }

  return {
    get: getSubscriber,
    async createIfAbsent(subscriber) {
      return attempt(() =>
        client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              ...subscriberKey(subscriber.userId),
              email: subscriber.email,
              enabled: subscriber.enabled,
              enabledSince: subscriber.enabledSince,
              deliverability: subscriber.deliverability,
              updatedAt: subscriber.updatedAt,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          }),
        ),
      );
    },
    async setEnabled(userId, enabled, now) {
      const iso = now.toISOString();
      const base = {
        TableName: tableName,
        Key: subscriberKey(userId),
        ReturnValues: 'ALL_NEW' as const,
      };
      let result: { Attributes?: Row | undefined } | undefined;
      try {
        if (enabled) {
          try {
            result = await client.send(
              new UpdateCommand({
                ...base,
                UpdateExpression: 'SET #enabled = :enabled, enabledSince = :now, updatedAt = :now',
                ConditionExpression: 'attribute_exists(pk) AND #enabled = :off',
                ExpressionAttributeNames: ENABLED_NAME,
                ExpressionAttributeValues: { ':enabled': true, ':now': iso, ':off': false },
              }),
            );
          } catch (error) {
            if (!isConditionFailure(error)) throw error;
            result = await client.send(
              new UpdateCommand({
                ...base,
                UpdateExpression: 'SET #enabled = :enabled, updatedAt = :now',
                ConditionExpression: 'attribute_exists(pk)',
                ExpressionAttributeNames: ENABLED_NAME,
                ExpressionAttributeValues: { ':enabled': true, ':now': iso },
              }),
            );
          }
        } else {
          result = await client.send(
            new UpdateCommand({
              ...base,
              UpdateExpression: 'SET #enabled = :enabled, updatedAt = :now',
              ConditionExpression: 'attribute_exists(pk)',
              ExpressionAttributeNames: ENABLED_NAME,
              ExpressionAttributeValues: { ':enabled': false, ':now': iso },
            }),
          );
        }
      } catch (error) {
        if (isConditionFailure(error)) return undefined;
        throw error;
      }
      return toSubscriber(result?.Attributes);
    },
    async syncEmail(userId, email, now) {
      await attempt(() =>
        client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: subscriberKey(userId),
            UpdateExpression: 'SET #email = :email, deliverability = :ok, updatedAt = :now',
            ConditionExpression: 'attribute_exists(pk) AND #email <> :email',
            ExpressionAttributeNames: { '#email': 'email' },
            ExpressionAttributeValues: { ':email': email, ':ok': 'ok', ':now': now.toISOString() },
          }),
        ),
      );
    },
    async setDeliverability(userId, state, now) {
      await attempt(() =>
        client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: subscriberKey(userId),
            UpdateExpression: 'SET deliverability = :state, updatedAt = :now',
            ConditionExpression: 'attribute_exists(pk)',
            ExpressionAttributeValues: { ':state': state, ':now': now.toISOString() },
          }),
        ),
      );
    },
    async list() {
      const rows = await queryAll({
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': SUBSCRIBER_PK },
      });
      return rows.map(toSubscriber).filter((s): s is Subscriber => s !== undefined);
    },
    async putEventIfAbsent(event) {
      const detected = new Date(event.detectedAt);
      return attempt(() =>
        client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              pk: `${EVENT_PREFIX}${event.eventId}`,
              sk: META_SK,
              url: event.url,
              title: event.title,
              date: event.date,
              category: event.category,
              source: event.source,
              firstSeenAt: event.firstSeenAt,
              detectedAt: event.detectedAt,
              state: event.state,
              pendingKey: event.state === 'pending' ? PENDING_KEY : undefined,
              expiresAt: epochSeconds(detected, EVENT_RETENTION_DAYS),
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          }),
        ),
      );
    },
    async isBaselined(source) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { pk: BASELINE_PK, sk: `SOURCE#${source}` },
        }),
      );
      return result.Item !== undefined;
    },
    async putBaseline(source: NotificationSource, at: Date) {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { pk: BASELINE_PK, sk: `SOURCE#${source}`, at: at.toISOString() },
        }),
      );
    },
    async listPending() {
      const rows = await queryAll({
        IndexName: PENDING_INDEX,
        KeyConditionExpression: 'pendingKey = :pending',
        ExpressionAttributeValues: { ':pending': PENDING_KEY },
      });
      return rows
        .map(toEvent)
        .filter((event): event is NotificationEvent => event !== undefined)
        .sort((a, b) => a.detectedAt.localeCompare(b.detectedAt));
    },
    async setEventState(eventId, state) {
      await attempt(() =>
        client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: `${EVENT_PREFIX}${eventId}`, sk: META_SK },
            UpdateExpression: 'SET #state = :state REMOVE pendingKey',
            ConditionExpression: '#state = :pending',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':state': state, ':pending': 'pending' },
          }),
        ),
      );
    },
    async listDeliveries(eventId) {
      const rows = await queryAll({
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `${EVENT_PREFIX}${eventId}`,
          ':prefix': DELIVERY_PREFIX,
        },
      });
      return rows.map(toDelivery).filter((d): d is Delivery => d !== undefined);
    },
    async claimDelivery(eventId, userId, now, lease) {
      return attempt(() =>
        client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: `${EVENT_PREFIX}${eventId}`, sk: `${DELIVERY_PREFIX}${userId}` },
            UpdateExpression:
              'SET #status = :sending, leaseUntil = :lease, #attempts = if_not_exists(#attempts, :zero), expiresAt = :expiresAt',
            ConditionExpression:
              'attribute_not_exists(pk) OR #status = :retry OR (#status = :sending AND leaseUntil <= :now)',
            ExpressionAttributeNames: { '#status': 'status', '#attempts': 'attempts' },
            ExpressionAttributeValues: {
              ':sending': 'sending',
              ':retry': 'retry',
              ':lease': lease.toISOString(),
              ':now': now.toISOString(),
              ':zero': 0,
              ':expiresAt': epochSeconds(now, DELIVERY_RETENTION_DAYS),
            },
          }),
        ),
      );
    },
    async finishDelivery(eventId, userId, result: DeliveryResult) {
      const next = result.nextAttemptAt?.toISOString();
      await attempt(() =>
        client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: `${EVENT_PREFIX}${eventId}`, sk: `${DELIVERY_PREFIX}${userId}` },
            UpdateExpression:
              next === undefined
                ? 'SET #status = :status, #attempts = :attempts REMOVE leaseUntil, nextAttemptAt'
                : 'SET #status = :status, #attempts = :attempts, nextAttemptAt = :next REMOVE leaseUntil',
            ConditionExpression: '#status = :sending',
            ExpressionAttributeNames: { '#status': 'status', '#attempts': 'attempts' },
            ExpressionAttributeValues: {
              ':status': result.status,
              ':attempts': result.attempts,
              ':sending': 'sending',
              ...(next === undefined ? {} : { ':next': next }),
            },
          }),
        ),
      );
    },
  };
}
