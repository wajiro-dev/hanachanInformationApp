import { ParameterNotFound } from '@aws-sdk/client-ssm';
import { describe, expect, it, vi } from 'vitest';
import { createFlagReaders, isSendable } from '../../../src/notification/detector/flags.js';

const byName = (values: Record<string, string | undefined>) =>
  vi.fn(async (command: { input: { Name?: string } }) => {
    const value = values[command.input.Name ?? ''];
    return { Parameter: value === undefined ? undefined : { Value: value } };
  });

const PREFIX = '/hanachan/dev/';
const readers = (values: Record<string, string | undefined>) =>
  createFlagReaders({ send: byName(values) as never }, PREFIX);

describe('notification flags', () => {
  it('is enabled only when the value is true', async () => {
    expect(await readers({ [`${PREFIX}notification/enabled`]: 'true' }).readEnabled()).toBe(true);
    for (const value of ['false', 'TRUE', '', undefined])
      expect(await readers({ [`${PREFIX}notification/enabled`]: value }).readEnabled()).toBe(false);
  });

  it('treats a read failure as disabled', async () => {
    const send = vi.fn(async () => {
      throw new ParameterNotFound({ message: 'x', $metadata: {} });
    });
    const failing = createFlagReaders({ send }, PREFIX);
    expect(await failing.readEnabled()).toBe(false);
    expect(await failing.readContact()).toBeUndefined();
    expect(await failing.readUnsubscribeSecret()).toBeUndefined();
  });

  it('reads contact and secret from the notification namespace and treats empty as missing', async () => {
    const values = {
      [`${PREFIX}notification/enabled`]: 'true',
      [`${PREFIX}notification/contact`]: 'ops@example.com',
      [`${PREFIX}notification/unsubscribe-secret`]: 's3cret',
    };
    const settings = await readers(values).readSettings();
    expect(settings).toEqual({
      enabled: true,
      contact: 'ops@example.com',
      unsubscribeSecret: 's3cret',
    });
    expect(isSendable(settings)).toBe(true);

    for (const missing of ['contact', 'unsubscribe-secret']) {
      const partial = await readers({
        ...values,
        [`${PREFIX}notification/${missing}`]: '  ',
      }).readSettings();
      expect(isSendable(partial)).toBe(false);
    }
    const disabled = await readers({
      ...values,
      [`${PREFIX}notification/enabled`]: 'false',
    }).readSettings();
    expect(isSendable(disabled)).toBe(false);
  });
});
