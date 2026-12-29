import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { createDynamoUsageLimiter, type DynamoSender } from '../../src/chatbot/dynamo-limiter.js';
import { describeUsageLimiterContract, limits, T0 } from './limiter-contract.js';

type Item = { count: number; expiresAt: number };

class CanceledError extends Error {
  override readonly name = 'TransactionCanceledException';
  constructor(readonly CancellationReasons: { Code: string }[]) {
    super('Transaction cancelled');
  }
}

/** TransactWriteItems の条件付き加算だけを再現する偽の DynamoDB。 */
function createFakeDynamo(): DynamoSender & { readonly rows: Map<string, Item> } {
  const rows = new Map<string, Item>();
  return {
    rows,
    async send(command: TransactWriteCommand): Promise<unknown> {
      const items = command.input.TransactItems ?? [];
      const prepared = items.map((t) => {
        const u = t.Update!;
        const key = `${String(u.Key!.pk)}|${String(u.Key!.sk)}`;
        const values = u.ExpressionAttributeValues!;
        const current = rows.get(key)?.count;
        const limit = values[':limit'] as number;
        const ok = current === undefined ? limit > 0 : current < limit;
        return { key, ok, exp: values[':exp'] as number };
      });
      if (prepared.some((p) => !p.ok)) {
        throw new CanceledError(
          prepared.map((p) => ({ Code: p.ok ? 'None' : 'ConditionalCheckFailed' })),
        );
      }
      for (const p of prepared) {
        rows.set(p.key, { count: (rows.get(p.key)?.count ?? 0) + 1, expiresAt: p.exp });
      }
      return {};
    },
  };
}

describeUsageLimiterContract('dynamo', () => createDynamoUsageLimiter(createFakeDynamo(), 't'));

describe('dynamo usage limiter', () => {
  it('uses the designed keys and TTL attribute', async () => {
    const fake = createFakeDynamo();
    await createDynamoUsageLimiter(fake, 't').admit('u1', T0, limits());
    const t0s = Math.floor(T0.getTime() / 1000);
    expect([...fake.rows.keys()].sort()).toEqual([
      'GLOBAL|D#20260610',
      'USER#u1|D#20260610',
      'USER#u1|H#2026061003',
    ]);
    // 時間枠は終了(04:00)+2時間、日枠は終了(JST 24:00)+2日
    expect(fake.rows.get('USER#u1|H#2026061003')).toEqual({
      count: 1,
      expiresAt: t0s + 40 * 60 + 2 * 3600,
    });
    expect(fake.rows.get('GLOBAL|D#20260610')?.expiresAt).toBe(
      t0s + (11 * 60 + 40) * 60 + 2 * 86400,
    );
  });

  it('sends all three counters in a single transaction', async () => {
    const sent: TransactWriteCommand[] = [];
    const client: DynamoSender = {
      async send(c) {
        sent.push(c);
        return {};
      },
    };
    await createDynamoUsageLimiter(client, 'tbl').admit('u1', T0, limits());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.input.TransactItems).toHaveLength(3);
    expect(sent[0]!.input.TransactItems![0]!.Update!.TableName).toBe('tbl');
  });

  const failing = (error: unknown): DynamoSender => ({
    async send() {
      throw error;
    },
  });

  it('throws when the cancellation is a transaction conflict', async () => {
    const error = new CanceledError([
      { Code: 'None' },
      { Code: 'TransactionConflict' },
      { Code: 'None' },
    ]);
    await expect(
      createDynamoUsageLimiter(failing(error), 't').admit('u', T0, limits()),
    ).rejects.toBe(error);
  });

  it('throws when a conflict is mixed with a limit rejection', async () => {
    const error = new CanceledError([
      { Code: 'ConditionalCheckFailed' },
      { Code: 'ThrottlingError' },
      { Code: 'None' },
    ]);
    await expect(
      createDynamoUsageLimiter(failing(error), 't').admit('u', T0, limits()),
    ).rejects.toBe(error);
  });

  it('throws on throttling and network errors', async () => {
    for (const error of [
      Object.assign(new Error('slow down'), { name: 'ThrottlingException' }),
      new Error('socket hang up'),
    ]) {
      await expect(
        createDynamoUsageLimiter(failing(error), 't').admit('u', T0, limits()),
      ).rejects.toBe(error);
    }
  });

  it('throws when cancelled without any identifiable reason', async () => {
    const error = new CanceledError([{ Code: 'None' }, { Code: 'None' }, { Code: 'None' }]);
    await expect(
      createDynamoUsageLimiter(failing(error), 't').admit('u', T0, limits()),
    ).rejects.toBe(error);
  });
});
