import { JwtExpiredError, JwtInvalidSignatureError } from 'aws-jwt-verify/error';
import { describe, expect, it, vi } from 'vitest';
import {
  createCognitoAuthProvider,
  type CognitoLike,
  type IdTokenVerifier,
} from '../../src/auth/cognito-provider.js';
import type { AuthSettings } from '../../src/auth/settings.js';

const settings: AuthSettings = {
  region: 'ap-northeast-1',
  userPoolId: 'ap-northeast-1_abc',
  clientId: 'client123',
  cognitoDomain: 'example.auth.ap-northeast-1.amazoncognito.com',
  redirectUri: 'https://d111.cloudfront.net/auth/callback',
  logoutUri: 'https://d111.cloudfront.net/login',
};

const tokens = { idToken: 'id', accessToken: 'at', refreshToken: 'rt' };

function setup(options: {
  verify?: IdTokenVerifier['verify'];
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}) {
  const verify = vi.fn(options.verify ?? (async () => ({ sub: 'u1', email: 'fan@example.com' })));
  const fetchImpl = vi.fn(
    options.fetchImpl ??
      (async () =>
        Response.json(
          { id_token: 'id', access_token: 'at', refresh_token: 'rt' },
          { status: 200 },
        )),
  );
  const provider = createCognitoAuthProvider({
    settings: { get: async () => settings },
    client: { send: vi.fn() } as unknown as CognitoLike,
    fetch: fetchImpl as unknown as typeof fetch,
    createVerifier: () => ({ verify }),
  });
  return { provider, verify, fetchImpl };
}

describe('startGoogleLogin', () => {
  it('builds the authorize URL for Google with PKCE', async () => {
    const { provider } = setup({});
    const res = await provider.startGoogleLogin({ state: 'st', codeChallenge: 'chal' });
    if (!res.ok) throw new Error('start failed');
    const url = new URL(res.value.redirectUrl);
    expect(url.origin).toBe(`https://${settings.cognitoDomain}`);
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client123',
      redirect_uri: settings.redirectUri,
      scope: 'openid email',
      identity_provider: 'Google',
      state: 'st',
      code_challenge: 'chal',
      code_challenge_method: 'S256',
    });
  });
});

describe('completeGoogleLogin', () => {
  it('exchanges the code with the verifier and returns verified tokens', async () => {
    const { provider, fetchImpl, verify } = setup({});
    const res = await provider.completeGoogleLogin({ code: 'abc', codeVerifier: 'ver' });
    expect(res).toEqual({ ok: true, value: tokens });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://${settings.cognitoDomain}/oauth2/token`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client123',
      code: 'abc',
      redirect_uri: settings.redirectUri,
      code_verifier: 'ver',
    });
    expect(verify).toHaveBeenCalledWith('id');
  });

  it('maps a rejected exchange to google_denied', async () => {
    const { provider } = setup({
      fetchImpl: async () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    });
    const res = await provider.completeGoogleLogin({ code: 'abc', codeVerifier: 'ver' });
    expect(res).toEqual({ ok: false, error: { kind: 'google_denied' } });
  });

  it('maps a network failure to unavailable', async () => {
    const { provider } = setup({
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const res = await provider.completeGoogleLogin({ code: 'abc', codeVerifier: 'ver' });
    expect(res).toEqual({ ok: false, error: { kind: 'unavailable' } });
  });

  it('maps a response without tokens to unavailable', async () => {
    const { provider } = setup({ fetchImpl: async () => Response.json({}, { status: 200 }) });
    const res = await provider.completeGoogleLogin({ code: 'abc', codeVerifier: 'ver' });
    expect(res).toEqual({ ok: false, error: { kind: 'unavailable' } });
  });

  it('rejects tokens whose id token fails verification', async () => {
    const { provider } = setup({
      verify: async () => {
        throw new JwtInvalidSignatureError('bad signature');
      },
    });
    const res = await provider.completeGoogleLogin({ code: 'abc', codeVerifier: 'ver' });
    expect(res).toEqual({ ok: false, error: { kind: 'google_denied' } });
  });
});

describe('verifySession', () => {
  it('returns the user for a valid id token', async () => {
    const { provider } = setup({});
    expect(await provider.verifySession(tokens)).toEqual({
      kind: 'ok',
      user: { id: 'u1', email: 'fan@example.com' },
    });
  });

  it('reports an expired token as expired', async () => {
    const { provider } = setup({
      verify: async () => {
        throw new JwtExpiredError('expired', 1, '2');
      },
    });
    expect(await provider.verifySession(tokens)).toEqual({ kind: 'expired' });
  });

  it('treats a forged, wrong-client or malformed token as invalid', async () => {
    const { provider } = setup({
      verify: async () => {
        throw new JwtInvalidSignatureError('bad signature');
      },
    });
    expect(await provider.verifySession(tokens)).toEqual({ kind: 'invalid' });
  });

  it('treats a payload without the expected claims as invalid', async () => {
    const noEmail = setup({ verify: async () => ({ sub: 'u1' }) });
    expect(await noEmail.provider.verifySession(tokens)).toEqual({ kind: 'invalid' });
    const noSub = setup({ verify: async () => ({ email: 'fan@example.com' }) });
    expect(await noSub.provider.verifySession(tokens)).toEqual({ kind: 'invalid' });
  });

  it('does not treat an infrastructure failure as an invalid session', async () => {
    const { provider } = setup({
      verify: async () => {
        throw new Error('network');
      },
    });
    await expect(provider.verifySession(tokens)).rejects.toThrow('network');
  });
});
