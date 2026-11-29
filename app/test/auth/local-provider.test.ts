import { describe, expect, it } from 'vitest';
import { LOCAL_CODE, createLocalAuthProvider } from '../../src/auth/local-provider.js';

const EMAIL = 'fan@example.com';
const PASSWORD = 'Abcdefgh12';

function setup(options: Parameters<typeof createLocalAuthProvider>[0] = {}) {
  let now = 1_000_000;
  const provider = createLocalAuthProvider({ now: () => now, ...options });
  return {
    provider,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function registered(provider: ReturnType<typeof createLocalAuthProvider>) {
  await provider.signUp({ email: EMAIL, password: PASSWORD });
  await provider.confirmSignUp({ email: EMAIL, code: LOCAL_CODE });
}

describe('sign up and confirmation', () => {
  it('creates an unconfirmed user that cannot sign in until confirmed', async () => {
    const { provider } = setup();
    expect((await provider.signUp({ email: EMAIL, password: PASSWORD })).ok).toBe(true);
    const res = await provider.signIn({ email: EMAIL, password: PASSWORD });
    expect(res).toEqual({ ok: false, error: { kind: 'unconfirmed' } });
  });

  it('rejects a password that violates the policy', async () => {
    const { provider } = setup();
    const res = await provider.signUp({ email: EMAIL, password: 'short' });
    expect(res).toEqual({ ok: false, error: { kind: 'invalid_password' } });
  });

  it('confirms with the correct code and then allows sign in', async () => {
    const { provider } = setup();
    await registered(provider);
    const res = await provider.signIn({ email: EMAIL, password: PASSWORD });
    expect(res.ok).toBe(true);
  });

  it('rejects a wrong code', async () => {
    const { provider } = setup();
    await provider.signUp({ email: EMAIL, password: PASSWORD });
    const res = await provider.confirmSignUp({ email: EMAIL, code: '111111' });
    expect(res).toEqual({ ok: false, error: { kind: 'code_invalid' } });
  });

  it('returns the same result when signing up with an existing email', async () => {
    const { provider } = setup();
    await registered(provider);
    const again = await provider.signUp({ email: EMAIL, password: 'Another1234' });
    expect(again).toEqual({ ok: true, value: undefined });
    expect((await provider.signIn({ email: EMAIL, password: PASSWORD })).ok).toBe(true);
  });

  it('reports a delivery failure when simulated', async () => {
    const { provider } = setup({ deliveryFails: () => true });
    const res = await provider.signUp({ email: EMAIL, password: PASSWORD });
    expect(res).toEqual({ ok: false, error: { kind: 'delivery_failed' } });
  });

  it('resend succeeds silently for unknown and confirmed users', async () => {
    const { provider } = setup();
    expect((await provider.resendConfirmation({ email: 'nobody@example.com' })).ok).toBe(true);
    await registered(provider);
    expect((await provider.resendConfirmation({ email: EMAIL })).ok).toBe(true);
  });
});

describe('sign in', () => {
  it('rejects unknown users and wrong passwords with the same error', async () => {
    const { provider } = setup();
    await registered(provider);
    const unknown = await provider.signIn({ email: 'x@example.com', password: PASSWORD });
    const wrong = await provider.signIn({ email: EMAIL, password: 'Wrongpass123' });
    expect(unknown).toEqual({ ok: false, error: { kind: 'invalid_credentials' } });
    expect(wrong).toEqual(unknown);
  });

  it('locks the account after repeated failures and unlocks after the lock period', async () => {
    const { provider, advance } = setup();
    await registered(provider);
    for (let i = 0; i < 5; i++) {
      await provider.signIn({ email: EMAIL, password: 'Wrongpass123' });
    }
    const locked = await provider.signIn({ email: EMAIL, password: PASSWORD });
    expect(locked).toEqual({ ok: false, error: { kind: 'locked_out' } });
    advance(16 * 60 * 1000);
    expect((await provider.signIn({ email: EMAIL, password: PASSWORD })).ok).toBe(true);
  });
});

describe('sessions', () => {
  it('verifies tokens issued at sign in and returns a stable user id', async () => {
    const { provider } = setup();
    await registered(provider);
    const a = await provider.signIn({ email: EMAIL, password: PASSWORD });
    const b = await provider.signIn({ email: EMAIL, password: PASSWORD });
    if (!a.ok || !b.ok) throw new Error('sign in failed');
    const checkA = await provider.verifySession(a.value);
    const checkB = await provider.verifySession(b.value);
    expect(checkA.kind).toBe('ok');
    if (checkA.kind === 'ok' && checkB.kind === 'ok') {
      expect(checkA.user.email).toBe(EMAIL);
      expect(checkA.user.id).toBe(checkB.user.id);
    }
  });

  it('treats unknown or tampered tokens as invalid', async () => {
    const { provider } = setup();
    const res = await provider.verifySession({
      idToken: 'forged',
      accessToken: 'forged',
      refreshToken: 'forged',
    });
    expect(res).toEqual({ kind: 'invalid' });
  });

  it('reports expired id tokens and refreshes them with the refresh token', async () => {
    const { provider, advance } = setup();
    await registered(provider);
    const signed = await provider.signIn({ email: EMAIL, password: PASSWORD });
    if (!signed.ok) throw new Error('sign in failed');
    advance(61 * 60 * 1000);
    expect(await provider.verifySession(signed.value)).toEqual({ kind: 'expired' });
    const refreshed = await provider.refresh({ refreshToken: signed.value.refreshToken });
    if (!refreshed.ok) throw new Error('refresh failed');
    expect(refreshed.value.refreshToken).toBe(signed.value.refreshToken);
    expect((await provider.verifySession(refreshed.value)).kind).toBe('ok');
  });

  it('rejects refresh after one day', async () => {
    const { provider, advance } = setup();
    await registered(provider);
    const signed = await provider.signIn({ email: EMAIL, password: PASSWORD });
    if (!signed.ok) throw new Error('sign in failed');
    advance(25 * 60 * 60 * 1000);
    const res = await provider.refresh({ refreshToken: signed.value.refreshToken });
    expect(res.ok).toBe(false);
  });

  it('invalidates tokens on sign out', async () => {
    const { provider } = setup();
    await registered(provider);
    const signed = await provider.signIn({ email: EMAIL, password: PASSWORD });
    if (!signed.ok) throw new Error('sign in failed');
    await provider.signOut({ accessToken: signed.value.accessToken });
    expect(await provider.verifySession(signed.value)).toEqual({ kind: 'invalid' });
    expect((await provider.refresh({ refreshToken: signed.value.refreshToken })).ok).toBe(false);
  });
});

describe('password reset', () => {
  it('succeeds for unknown emails without creating a code', async () => {
    const { provider } = setup();
    expect((await provider.forgotPassword({ email: 'nobody@example.com' })).ok).toBe(true);
    const res = await provider.confirmForgotPassword({
      email: 'nobody@example.com',
      code: LOCAL_CODE,
      newPassword: 'Newpassw0rd1',
    });
    expect(res).toEqual({ ok: false, error: { kind: 'code_invalid' } });
  });

  it('resets the password with the correct code', async () => {
    const { provider } = setup();
    await registered(provider);
    await provider.forgotPassword({ email: EMAIL });
    const res = await provider.confirmForgotPassword({
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: 'Newpassw0rd1',
    });
    expect(res.ok).toBe(true);
    expect((await provider.signIn({ email: EMAIL, password: PASSWORD })).ok).toBe(false);
    expect((await provider.signIn({ email: EMAIL, password: 'Newpassw0rd1' })).ok).toBe(true);
  });

  it('rejects a wrong code and a weak new password', async () => {
    const { provider } = setup();
    await registered(provider);
    await provider.forgotPassword({ email: EMAIL });
    const wrong = await provider.confirmForgotPassword({
      email: EMAIL,
      code: '999999',
      newPassword: 'Newpassw0rd1',
    });
    expect(wrong).toEqual({ ok: false, error: { kind: 'code_invalid' } });
    const weak = await provider.confirmForgotPassword({
      email: EMAIL,
      code: LOCAL_CODE,
      newPassword: 'weak',
    });
    expect(weak).toEqual({ ok: false, error: { kind: 'invalid_password' } });
  });

  it('reports a delivery failure when simulated', async () => {
    let failing = false;
    const { provider } = setup({ deliveryFails: () => failing });
    await registered(provider);
    failing = true;
    const res = await provider.forgotPassword({ email: EMAIL });
    expect(res).toEqual({ ok: false, error: { kind: 'delivery_failed' } });
  });
});

describe('google login', () => {
  it('redirects to the local callback and signs in a fixed user', async () => {
    const { provider } = setup();
    const start = await provider.startGoogleLogin({ state: 'st', codeChallenge: 'ch' });
    if (!start.ok) throw new Error('start failed');
    const url = new URL(start.value.redirectUrl, 'http://localhost');
    expect(url.pathname).toBe('/auth/callback');
    expect(url.searchParams.get('state')).toBe('st');
    const code = url.searchParams.get('code') ?? '';
    const done = await provider.completeGoogleLogin({ code, codeVerifier: 'v' });
    if (!done.ok) throw new Error('complete failed');
    expect((await provider.verifySession(done.value)).kind).toBe('ok');
  });

  it('rejects an unknown code', async () => {
    const { provider } = setup();
    const res = await provider.completeGoogleLogin({ code: 'bad', codeVerifier: 'v' });
    expect(res).toEqual({ ok: false, error: { kind: 'google_denied' } });
  });
});
