import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { ServiceDefinition } from '../services/registry.js';
import type { SsmLike } from '../services/secrets.js';
import { DEFAULT_CHAT_LIMITS, type ChatLimits } from './types.js';

export interface ChatSettings {
  readonly enabled: boolean;
  readonly limits: ChatLimits;
}

export interface ChatSettingsProvider {
  read(): Promise<ChatSettings>;
}

/** 設定のメモリキャッシュの有効期間(ミリ秒)。 */
export const CHAT_SETTINGS_CACHE_MS = 60_000;

/** 上限値ごとの許容範囲(両端を含む整数)。範囲外は既定値に置き換える。 */
const LIMIT_RANGES: Readonly<Record<keyof ChatLimits, readonly [number, number]>> = {
  perUserPerHour: [1, 1000],
  perUserPerDay: [1, 10_000],
  globalPerDay: [1, 100_000],
  maxQuestionChars: [1, 1000],
  maxOutputTokens: [1, 2000],
};

/** 上限値の JSON 文字列を検証する。読めない・不正な項目は既定値にする。 */
export function parseChatLimits(raw: string | undefined): ChatLimits {
  if (raw === undefined) return DEFAULT_CHAT_LIMITS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_CHAT_LIMITS;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return DEFAULT_CHAT_LIMITS;
  }
  const record = parsed as Record<string, unknown>;
  const result: Record<string, number> = {};
  for (const key of Object.keys(LIMIT_RANGES) as (keyof ChatLimits)[]) {
    const [min, max] = LIMIT_RANGES[key];
    const value = Object.hasOwn(record, key) ? record[key] : undefined;
    result[key] =
      typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
        ? value
        : DEFAULT_CHAT_LIMITS[key];
  }
  return result as unknown as ChatLimits;
}

export function createLocalChatSettingsProvider(
  env: Readonly<Record<string, string | undefined>>,
): ChatSettingsProvider {
  return {
    async read() {
      return { enabled: env['CHAT_ENABLED'] === 'true', limits: DEFAULT_CHAT_LIMITS };
    },
  };
}

export function createAwsChatSettingsProvider(
  client: SsmLike,
  prefix: string,
  now: () => number = Date.now,
): ChatSettingsProvider {
  async function readParameter(name: string): Promise<string | undefined> {
    try {
      const res = await client.send(
        new GetParameterCommand({ Name: `${prefix}${name}`, WithDecryption: true }),
      );
      return res.Parameter?.Value;
    } catch {
      return undefined;
    }
  }

  async function load(): Promise<ChatSettings> {
    const [enabled, limits] = await Promise.all([
      readParameter('chat/enabled'),
      readParameter('chat/limits'),
    ]);
    return { enabled: enabled === 'true', limits: parseChatLimits(limits) };
  }

  let cached: { readonly expiresAt: number; readonly value: Promise<ChatSettings> } | undefined;
  return {
    read() {
      const current = now();
      if (cached !== undefined && current < cached.expiresAt) return cached.value;
      const value = load();
      cached = { expiresAt: current + CHAT_SETTINGS_CACHE_MS, value };
      return value;
    },
  };
}

export const chatSettingsDefinition: ServiceDefinition<ChatSettingsProvider> = {
  name: 'chat-settings',
  createLocal: () => createLocalChatSettingsProvider(process.env),
  createAws: (_context, aws) =>
    createAwsChatSettingsProvider(new SSMClient({ region: aws.region }), aws.secretsPrefix),
};
