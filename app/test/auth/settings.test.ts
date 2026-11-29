import { describe, expect, it, vi } from 'vitest';
import { AuthSettingsError, createAuthSettingsLoader } from '../../src/auth/settings.js';
import { SecretNotFoundError, type SecretProvider } from '../../src/services/secrets.js';

const valid = {
  region: 'ap-northeast-1',
  userPoolId: 'ap-northeast-1_abc123',
  clientId: 'client123',
  cognitoDomain: 'hanachan-dev-1234.auth.ap-northeast-1.amazoncognito.com',
  redirectUri: 'https://d111.cloudfront.net/auth/callback',
  logoutUri: 'https://d111.cloudfront.net/login',
};

function secrets(value: string | Error): {
  provider: SecretProvider;
  getSecret: ReturnType<typeof vi.fn>;
} {
  const getSecret = vi.fn(async () => {
    if (value instanceof Error) throw value;
    return value;
  });
  return { provider: { getSecret }, getSecret };
}

describe('createAuthSettingsLoader', () => {
  it('reads and validates the JSON settings', async () => {
    const { provider, getSecret } = secrets(JSON.stringify(valid));
    const settings = await createAuthSettingsLoader(provider).get();
    expect(settings).toEqual(valid);
    expect(getSecret).toHaveBeenCalledWith('auth/config');
  });

  it('reuses the result after the first successful read', async () => {
    const { provider, getSecret } = secrets(JSON.stringify(valid));
    const loader = createAuthSettingsLoader(provider);
    await loader.get();
    await loader.get();
    expect(getSecret).toHaveBeenCalledTimes(1);
  });

  it('names the missing field without echoing values', async () => {
    const rest: Partial<typeof valid> = { ...valid };
    delete rest.clientId;
    const { provider } = secrets(JSON.stringify(rest));
    const error = await createAuthSettingsLoader(provider)
      .get()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthSettingsError);
    expect((error as Error).message).toContain('clientId');
    expect((error as Error).message).not.toContain('hanachan-dev-1234');
  });

  it('rejects malformed JSON', async () => {
    const { provider } = secrets('not json {{{');
    await expect(createAuthSettingsLoader(provider).get()).rejects.toBeInstanceOf(
      AuthSettingsError,
    );
  });

  it('rejects an invalid redirect URI', async () => {
    const { provider } = secrets(JSON.stringify({ ...valid, redirectUri: 'nope' }));
    const error = await createAuthSettingsLoader(provider)
      .get()
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain('redirectUri');
  });

  it('reports a missing parameter and retries on the next call', async () => {
    const getSecret = vi
      .fn<SecretProvider['getSecret']>()
      .mockRejectedValueOnce(new SecretNotFoundError('auth/config'))
      .mockResolvedValueOnce(JSON.stringify(valid));
    const loader = createAuthSettingsLoader({ getSecret });
    await expect(loader.get()).rejects.toBeInstanceOf(AuthSettingsError);
    await expect(loader.get()).resolves.toEqual(valid);
  });
});
