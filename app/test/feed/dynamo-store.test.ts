import { PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { createDynamoFeedStore } from '../../src/feed/dynamo-store.js';
import type { ParsedItem, SourceState } from '../../src/feed/types.js';

type Row = Record<string, unknown>;

/** 項目の更新式(SET a = b, ...)と if_not_exists を解釈する最小の DynamoDB 代役。 */
function createFakeClient(pageSize = 1000) {
  const table = new Map<string, Row>();
  const updates: UpdateCommand[] = [];
  const puts: PutCommand[] = [];
  let queries = 0;
  const keyOf = (pk: unknown, sk: unknown): string => `${String(pk)}|${String(sk)}`;

  const client = {
    send(command: unknown): Promise<unknown> {
      if (command instanceof UpdateCommand) {
        updates.push(command);
        const input = command.input;
        const names = input.ExpressionAttributeNames ?? {};
        const values = input.ExpressionAttributeValues ?? {};
        const key = input.Key as Row;
        const k = keyOf(key.pk, key.sk);
        const row: Row = table.get(k) ?? { ...key };
        const expression = (input.UpdateExpression ?? '').replace(/^SET\s+/, '');
        for (const assignment of expression.split(/,\s*(?![^()]*\))/)) {
          const [left, right] = assignment.split(/\s*=\s*/) as [string, string];
          const name = names[left.trim()] ?? left.trim();
          const ine = /^if_not_exists\(([^,]+),\s*([^)]+)\)$/.exec(right.trim());
          if (ine) {
            const target = names[ine[1]!.trim()] ?? ine[1]!.trim();
            if (row[target] === undefined) row[name] = values[ine[2]!.trim()];
          } else {
            row[name] = values[right.trim()];
          }
        }
        table.set(k, row);
        return Promise.resolve({});
      }
      if (command instanceof PutCommand) {
        puts.push(command);
        const item = command.input.Item as Row;
        table.set(keyOf(item.pk, item.sk), item);
        return Promise.resolve({});
      }
      if (command instanceof QueryCommand) {
        queries += 1;
        const pk = (command.input.ExpressionAttributeValues ?? {})[':pk'];
        const rows = [...table.values()]
          .filter((row) => row.pk === pk)
          .sort((a, b) => String(a.sk).localeCompare(String(b.sk)));
        const start = command.input.ExclusiveStartKey
          ? rows.findIndex((row) => row.sk === command.input.ExclusiveStartKey?.sk) + 1
          : 0;
        const page = rows.slice(start, start + pageSize);
        const last = page[page.length - 1];
        return Promise.resolve({
          Items: page,
          LastEvaluatedKey:
            start + pageSize < rows.length && last ? { pk: last.pk, sk: last.sk } : undefined,
        });
      }
      return Promise.reject(new Error('unexpected command'));
    },
  };
  return {
    client: client as unknown as DynamoDBDocumentClient,
    table,
    updates,
    puts,
    queryCount: () => queries,
  };
}

const T0 = new Date('2026-05-01T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const item = (n: number, title = `t${n}`): ParsedItem => ({
  url: `https://equal-love.jp/news/detail/${n}`,
  title,
  date: '2026-05-01',
  category: 'NEWS',
});

describe('DynamoDB feed store', () => {
  it('同じ URL を2回保存しても1件で、初回取得時刻は変わらず最終取得時刻は更新される', async () => {
    const fake = createFakeClient();
    const store = createDynamoFeedStore(fake.client, 'tbl');
    await store.writer.upsertItems('news', [item(1, 'old')], T0);
    const later = new Date(T0.getTime() + DAY);
    await store.writer.upsertItems('news', [item(1, 'new')], later);

    const snapshot = await store.reader.readSnapshot(later);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]).toMatchObject({
      title: 'new',
      firstSeenAt: T0.toISOString(),
      lastSeenAt: later.toISOString(),
      source: 'news',
    });
    const update = fake.updates[0]!.input;
    expect(update.TableName).toBe('tbl');
    expect(update.Key).toEqual({
      pk: 'FEED#official',
      sk: 'ITEM#https://equal-love.jp/news/detail/1',
    });
    expect(update.UpdateExpression).toContain('if_not_exists');
  });

  it('項目に取得時刻 + 30日の TTL(epoch 秒)が付く', async () => {
    const fake = createFakeClient();
    const store = createDynamoFeedStore(fake.client, 'tbl');
    await store.writer.upsertItems('news', [item(1)], T0);
    const row = [...fake.table.values()][0]!;
    expect(row.expiresAt).toBe(Math.floor(T0.getTime() / 1000) + 30 * 86400);
  });

  it('期限切れ項目(expiresAt <= now)はスナップショットに出ない', async () => {
    const fake = createFakeClient();
    const store = createDynamoFeedStore(fake.client, 'tbl');
    await store.writer.upsertItems('news', [item(1)], T0);
    const expiry = new Date(T0.getTime() + 30 * DAY);
    expect((await store.reader.readSnapshot(new Date(expiry.getTime() - 1000))).items).toHaveLength(
      1,
    );
    expect((await store.reader.readSnapshot(expiry)).items).toHaveLength(0);
  });

  it('取得状態とゲートは期限なしで保持され、期限後も読める', async () => {
    const fake = createFakeClient();
    const store = createDynamoFeedStore(fake.client, 'tbl');
    const state: SourceState = {
      source: 'schedule',
      status: 'failed',
      lastAttemptAt: T0.toISOString(),
      lastSuccessAt: undefined,
      consecutiveFailures: 2,
      nextAttemptAt: T0.toISOString(),
    };
    await store.writer.putSourceState(state);
    await store.writer.putGate('disabled', T0);
    for (const row of fake.table.values()) expect(row).not.toHaveProperty('expiresAt');
    expect(fake.table.get('FEED#official|META#gate')).toMatchObject({ mode: 'disabled' });

    const snapshot = await store.reader.readSnapshot(new Date(T0.getTime() + 365 * DAY));
    expect(snapshot.mode).toBe('disabled');
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ source: 'news', status: 'never', consecutiveFailures: 0 }),
      state,
    ]);
    expect(await store.writer.readSources()).toEqual(snapshot.sources);
  });

  it('未記録のゲートは undefined', async () => {
    const store = createDynamoFeedStore(createFakeClient().client, 'tbl');
    expect((await store.reader.readSnapshot(T0)).mode).toBeUndefined();
  });

  it('Query のページネーションを全ページ辿る', async () => {
    const fake = createFakeClient(2);
    const store = createDynamoFeedStore(fake.client, 'tbl');
    await store.writer.upsertItems('news', [item(1), item(2), item(3), item(4), item(5)], T0);
    const snapshot = await store.reader.readSnapshot(T0);
    expect(snapshot.items).toHaveLength(5);
    expect(fake.queryCount()).toBeGreaterThan(1);
  });
});
