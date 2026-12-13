import { describe, expect, it } from 'vitest';
import { createUnsubscribeTokens } from '../../src/notification/unsubscribe-token.js';
import type { SecretProvider } from '../../src/services/secrets.js';

const secrets = (value: string | undefined): SecretProvider => ({
  getSecret: () =>
    value === undefined ? Promise.reject(new Error('missing')) : Promise.resolve(value),
});

describe('unsubscribe token', () => {
  const tokens = createUnsubscribeTokens(secrets('s3cret'));

  it('verifies a token it signed and returns only the user id', async () => {
    const token = await tokens.sign('user-1');
    expect(await tokens.verify(token)).toEqual({ userId: 'user-1' });
  });

  it('rejects a tampered signature or user id', async () => {
    const token = await tokens.sign('user-1');
    const [, signature] = token.split('.');
    const forged = `${Buffer.from('user-2').toString('base64url')}.${signature}`;
    expect(await tokens.verify(forged)).toBeUndefined();
    expect(await tokens.verify(`${token}x`)).toBeUndefined();
  });

  it('rejects tokens signed with another secret', async () => {
    const other = await createUnsubscribeTokens(secrets('other')).sign('user-1');
    expect(await tokens.verify(other)).toBeUndefined();
  });

  it.each(['', 'abc', 'a.b.c', '.', 'a.', '.b', '!!.??'])(
    'rejects malformed token %j',
    async (t) => {
      expect(await tokens.verify(t)).toBeUndefined();
    },
  );

  it('treats an unreadable secret as invalid when verifying, and throws when signing', async () => {
    const broken = createUnsubscribeTokens(secrets(undefined));
    const token = await tokens.sign('user-1');
    expect(await broken.verify(token)).toBeUndefined();
    await expect(broken.sign('user-1')).rejects.toThrow();
  });
});
