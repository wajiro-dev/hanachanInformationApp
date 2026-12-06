import { ParameterNotFound } from '@aws-sdk/client-ssm';
import { describe, expect, it, vi } from 'vitest';
import { createFlagReaders, type SsmLike } from '../../../src/feed/collector/flags.js';

function ssmReturning(value: string | undefined) {
  return vi.fn(async () => ({ Parameter: value === undefined ? undefined : { Value: value } }));
}

function readers(send: SsmLike['send']) {
  return createFlagReaders({ send }, '/hanachan/dev/');
}

describe('readAutoFetchMode', () => {
  it('値が true のときだけ enabled', async () => {
    const send = ssmReturning('true');
    expect(await readers(send).readAutoFetchMode()).toBe('enabled');
    const command = (send.mock.calls[0] as unknown[])[0] as { input: { Name: string } };
    expect(command.input.Name).toBe('/hanachan/dev/feed/auto-fetch-enabled');
  });

  it.each(['false', 'TRUE', '1', '', 'yes'])('値 %j は disabled', async (value) => {
    expect(await readers(ssmReturning(value)).readAutoFetchMode()).toBe('disabled');
  });

  it('未設定(値なし)は disabled', async () => {
    expect(await readers(ssmReturning(undefined)).readAutoFetchMode()).toBe('disabled');
  });

  it('ParameterNotFound は disabled', async () => {
    const send = vi.fn(async () => {
      throw new ParameterNotFound({ message: 'x', $metadata: {} });
    });
    expect(await readers(send).readAutoFetchMode()).toBe('disabled');
  });

  it('任意のエラーは disabled', async () => {
    const send = vi.fn(async () => {
      throw new Error('boom');
    });
    expect(await readers(send).readAutoFetchMode()).toBe('disabled');
  });

  it('キャッシュしない(2回呼ぶと SSM も2回呼ばれ、値の変化に追従する)', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Parameter: { Value: 'true' } })
      .mockResolvedValueOnce({ Parameter: { Value: 'false' } });
    const r = readers(send);
    expect(await r.readAutoFetchMode()).toBe('enabled');
    expect(await r.readAutoFetchMode()).toBe('disabled');
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('readContact', () => {
  it('feed/contact の値を返す', async () => {
    const send = ssmReturning('ops@example.com');
    expect(await readers(send).readContact()).toBe('ops@example.com');
    const command = (send.mock.calls[0] as unknown[])[0] as { input: { Name: string } };
    expect(command.input.Name).toBe('/hanachan/dev/feed/contact');
  });

  it('未設定・空は undefined', async () => {
    expect(await readers(ssmReturning(undefined)).readContact()).toBeUndefined();
    expect(await readers(ssmReturning('')).readContact()).toBeUndefined();
  });

  it('ParameterNotFound・任意のエラーは undefined', async () => {
    const notFound = vi.fn(async () => {
      throw new ParameterNotFound({ message: 'x', $metadata: {} });
    });
    const other = vi.fn(async () => {
      throw new Error('boom');
    });
    expect(await readers(notFound).readContact()).toBeUndefined();
    expect(await readers(other).readContact()).toBeUndefined();
  });
});
