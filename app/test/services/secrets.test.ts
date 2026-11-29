import { GetParameterCommand, ParameterNotFound } from '@aws-sdk/client-ssm';
import { describe, expect, it, vi } from 'vitest';
import {
  createAwsSecretProvider,
  createLocalSecretProvider,
  SecretNotFoundError,
} from '../../src/services/secrets.js';

describe('local secret provider', () => {
  const provider = createLocalSecretProvider({ SECRET_API_KEY: 'v1', SECRET_A_B: 'v2' });

  it('reads SECRET_<NAME> from env', async () => {
    await expect(provider.getSecret('api-key')).resolves.toBe('v1');
    await expect(provider.getSecret('a/b')).resolves.toBe('v2');
  });

  it('throws SecretNotFoundError with name only', async () => {
    const err = await provider.getSecret('missing').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SecretNotFoundError);
    expect((err as SecretNotFoundError).secretName).toBe('missing');
  });

  it('rejects invalid names with TypeError', async () => {
    await expect(provider.getSecret('bad name!')).rejects.toBeInstanceOf(TypeError);
  });
});

describe('aws secret provider', () => {
  it('fetches with decryption under the prefix and caches', async () => {
    const send = vi.fn(() => Promise.resolve({ Parameter: { Value: 'topsecret' } }));
    const provider = createAwsSecretProvider({ send }, '/hanachan/dev/');
    await expect(provider.getSecret('db')).resolves.toBe('topsecret');
    await provider.getSecret('db');
    expect(send).toHaveBeenCalledTimes(1);
    const command = (send.mock.calls[0] as unknown as [GetParameterCommand])[0];
    expect(command.input).toEqual({ Name: '/hanachan/dev/db', WithDecryption: true });
  });

  it('maps ParameterNotFound to SecretNotFoundError without leaking values', async () => {
    const send = vi.fn(() =>
      Promise.reject(new ParameterNotFound({ message: 'nope', $metadata: {} })),
    );
    const provider = createAwsSecretProvider({ send }, '/p/');
    const err = (await provider.getSecret('x').catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(SecretNotFoundError);
    expect(err.message).toBe('Secret not found: x');
  });
});
