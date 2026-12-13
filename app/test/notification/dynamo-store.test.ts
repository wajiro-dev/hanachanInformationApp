import { PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { createDynamoNotificationStore } from '../../src/notification/dynamo-store.js';
import { createFakeDynamo } from './fake-dynamo.js';
import { T0, describeStoreContract, event, later, subscriber } from './store-contract.js';

describeStoreContract('dynamo store', () =>
  createDynamoNotificationStore(createFakeDynamo().client, 'table'),
);

describe('dynamo store specifics', () => {
  it('writes ttl and a sparse pending key on events', async () => {
    const fake = createFakeDynamo();
    const store = createDynamoNotificationStore(fake.client, 'table');
    await store.putEventIfAbsent(event('e1'));
    await store.putEventIfAbsent(event('e2', { state: 'baselined' }));
    const e1 = fake.table.get('EVENT#e1|META');
    const e2 = fake.table.get('EVENT#e2|META');
    expect(e1).toMatchObject({ pendingKey: 'PENDING' });
    expect(e1?.expiresAt).toBe(Math.floor(T0.getTime() / 1000) + 90 * 86400);
    expect(e2?.pendingKey).toBeUndefined();
    await store.setEventState('e1', 'done', later(1));
    expect(fake.table.get('EVENT#e1|META')?.pendingKey).toBeUndefined();
  });

  it('keeps email addresses out of events and deliveries', async () => {
    const fake = createFakeDynamo();
    const store = createDynamoNotificationStore(fake.client, 'table');
    await store.createIfAbsent(subscriber('u1'));
    await store.putEventIfAbsent(event('e1'));
    await store.claimDelivery('e1', 'u1', T0, later(600_000));
    for (const [key, row] of fake.table) {
      if (key.startsWith('EVENT#')) expect(JSON.stringify(row)).not.toContain('@example.com');
    }
    expect(fake.table.get('EVENT#e1|DELIVERY#u1')?.expiresAt).toBe(
      Math.floor(T0.getTime() / 1000) + 90 * 86400,
    );
  });

  it('uses the sparse index for pending events and conditional writes', async () => {
    const fake = createFakeDynamo();
    const store = createDynamoNotificationStore(fake.client, 'table');
    await store.putEventIfAbsent(event('e1'));
    await store.listPending();
    await store.claimDelivery('e1', 'u1', T0, later(1));
    const query = fake.commands.find((c) => c instanceof QueryCommand) as QueryCommand;
    expect(query.input.IndexName).toBe('pending-index');
    const put = fake.commands.find((c) => c instanceof PutCommand) as PutCommand;
    expect(put.input.ConditionExpression).toBe('attribute_not_exists(pk)');
    const update = fake.commands.find((c) => c instanceof UpdateCommand) as UpdateCommand;
    expect(update.input.ConditionExpression).toContain(':retry');
  });

  it('counts only one of two concurrent claims', async () => {
    const store = createDynamoNotificationStore(createFakeDynamo().client, 'table');
    const results = await Promise.all([
      store.claimDelivery('e1', 'u1', T0, later(600_000)),
      store.claimDelivery('e1', 'u1', T0, later(600_000)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
