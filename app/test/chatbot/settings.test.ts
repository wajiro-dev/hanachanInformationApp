import { describe, expect, it } from 'vitest';
import type { GetParameterCommand } from '@aws-sdk/client-ssm';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import {
  CHAT_SETTINGS_CACHE_MS,
  chatSettingsDefinition,
  createAwsChatSettingsProvider,
  createLocalChatSettingsProvider,
} from '../../src/chatbot/settings.js';
import type { SsmLike } from '../../src/services/secrets.js';

type Reply = string | undefined | Error;

function fakeSsm(replies: Record<string, Reply>): SsmLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async send(command: GetParameterCommand) {
      const name = command.input.Name ?? '';
      calls.push(name);
      const reply = replies[name];
      if (reply instanceof Error) throw reply;
      return { Parameter: reply === undefined ? undefined : { Value: reply } };
    },
  };
}

const PREFIX = '/hanachan/dev/';
const ENABLED = `${PREFIX}chat/enabled`;
const LIMITS = `${PREFIX}chat/limits`;

function make(replies: Record<string, Reply>, clock = { now: 0 }) {
  const ssm = fakeSsm(replies);
  const provider = createAwsChatSettingsProvider(ssm, PREFIX, () => clock.now);
  return { ssm, provider, clock };
}

describe('aws chat settings: enabled', () => {
  it('is enabled only for the exact string "true"', async () => {
    const { provider } = make({ [ENABLED]: 'true' });
    expect((await provider.read()).enabled).toBe(true);
  });

  it.each([undefined, 'false', 'TRUE', '1', '', ' true'])('is disabled for %j', async (value) => {
    const { provider } = make({ [ENABLED]: value });
    expect((await provider.read()).enabled).toBe(false);
  });

  it('is disabled when reading fails', async () => {
    const { provider } = make({ [ENABLED]: new Error('boom') });
    expect((await provider.read()).enabled).toBe(false);
  });
});

describe('aws chat settings: limits', () => {
  it('uses defaults when missing or unreadable', async () => {
    expect((await make({ [ENABLED]: 'true' }).provider.read()).limits).toEqual(DEFAULT_CHAT_LIMITS);
    expect(
      (await make({ [ENABLED]: 'true', [LIMITS]: new Error('x') }).provider.read()).limits,
    ).toEqual(DEFAULT_CHAT_LIMITS);
  });

  it.each(['not json', '[1]', 'null', '"s"', '5'])(
    'uses defaults for invalid JSON %j',
    async (v) => {
      const { provider } = make({ [ENABLED]: 'true', [LIMITS]: v });
      expect((await provider.read()).limits).toEqual(DEFAULT_CHAT_LIMITS);
    },
  );

  it('applies valid values and keeps defaults for omitted keys', async () => {
    const { provider } = make({
      [ENABLED]: 'true',
      [LIMITS]: JSON.stringify({ perUserPerHour: 5, maxQuestionChars: 1000 }),
    });
    expect((await provider.read()).limits).toEqual({
      ...DEFAULT_CHAT_LIMITS,
      perUserPerHour: 5,
      maxQuestionChars: 1000,
    });
  });

  it('replaces out-of-range, non-integer and non-number items with defaults', async () => {
    const { provider } = make({
      [ENABLED]: 'true',
      [LIMITS]: JSON.stringify({
        perUserPerHour: 0,
        perUserPerDay: 1.5,
        globalPerDay: '10',
        maxQuestionChars: 1001,
        maxOutputTokens: 2001,
      }),
    });
    expect((await provider.read()).limits).toEqual(DEFAULT_CHAT_LIMITS);
  });

  it('keeps valid items while replacing only the invalid ones', async () => {
    const { provider } = make({
      [ENABLED]: 'true',
      [LIMITS]: JSON.stringify({ perUserPerHour: 3, maxOutputTokens: 99999, unknown: 1 }),
    });
    expect((await provider.read()).limits).toEqual({ ...DEFAULT_CHAT_LIMITS, perUserPerHour: 3 });
  });

  it('accepts the boundary values', async () => {
    const { provider } = make({
      [ENABLED]: 'true',
      [LIMITS]: JSON.stringify({ maxQuestionChars: 1, maxOutputTokens: 2000 }),
    });
    const { limits } = await provider.read();
    expect(limits.maxQuestionChars).toBe(1);
    expect(limits.maxOutputTokens).toBe(2000);
  });
});

describe('aws chat settings: cache', () => {
  it('caches for 60 seconds and re-reads afterwards', async () => {
    expect(CHAT_SETTINGS_CACHE_MS).toBe(60_000);
    const { provider, ssm, clock } = make({ [ENABLED]: 'true' });
    await provider.read();
    const first = ssm.calls.length;
    clock.now = 59_999;
    await provider.read();
    expect(ssm.calls.length).toBe(first);
    clock.now = 60_000;
    await provider.read();
    expect(ssm.calls.length).toBe(first * 2);
  });

  it('shares one read between concurrent callers', async () => {
    const { provider, ssm } = make({ [ENABLED]: 'true' });
    await Promise.all([provider.read(), provider.read()]);
    expect(ssm.calls.length).toBe(2);
  });
});

describe('local chat settings', () => {
  it('is enabled only when CHAT_ENABLED is "true"; limits are defaults', async () => {
    const on = await createLocalChatSettingsProvider({ CHAT_ENABLED: 'true' }).read();
    expect(on).toEqual({ enabled: true, limits: DEFAULT_CHAT_LIMITS });
    for (const value of [undefined, 'false', '1', '']) {
      const off = await createLocalChatSettingsProvider({ CHAT_ENABLED: value }).read();
      expect(off).toEqual({ enabled: false, limits: DEFAULT_CHAT_LIMITS });
    }
  });
});

describe('chatSettingsDefinition', () => {
  it('is registered under a name', () => {
    expect(chatSettingsDefinition.name).toBe('chat-settings');
  });
});
