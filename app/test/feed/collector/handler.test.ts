import { describe, expect, it, vi } from 'vitest';
import { createHandler, parseCollectorEnv } from '../../../src/feed/collector/handler.js';

const validEnv = {
  FEED_TABLE_NAME: 'feed-table',
  SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
  FEED_INTERVAL_HOURS: '6',
  AWS_REGION: 'ap-northeast-1',
};

describe('parseCollectorEnv', () => {
  it('正しい環境変数を解釈する', () => {
    expect(parseCollectorEnv(validEnv)).toEqual({
      tableName: 'feed-table',
      secretsPrefix: '/hanachan/dev/',
      intervalHours: 6,
      region: 'ap-northeast-1',
    });
  });

  it.each(['FEED_TABLE_NAME', 'SECRETS_PARAMETER_PREFIX', 'FEED_INTERVAL_HOURS', 'AWS_REGION'])(
    '%s が欠けるとエラー(名前を含む)',
    (name) => {
      const env: Record<string, string | undefined> = { ...validEnv, [name]: undefined };
      expect(() => parseCollectorEnv(env)).toThrow(name);
    },
  );

  it.each(['5', '25', '6.5', 'abc', ''])('FEED_INTERVAL_HOURS=%j は不正', (value) => {
    expect(() => parseCollectorEnv({ ...validEnv, FEED_INTERVAL_HOURS: value })).toThrow(
      'FEED_INTERVAL_HOURS',
    );
  });

  it.each(['6', '12', '24'])('FEED_INTERVAL_HOURS=%s は有効', (value) => {
    expect(parseCollectorEnv({ ...validEnv, FEED_INTERVAL_HOURS: value }).intervalHours).toBe(
      Number(value),
    );
  });
});

describe('createHandler', () => {
  it('環境変数が不正ならハンドラ呼び出し時に reject し、依存を組み立てない', async () => {
    const run = vi.fn(async () => undefined);
    const build = vi.fn();
    const handler = createHandler({ env: {}, run, buildDeps: build });
    await expect(handler()).rejects.toThrow('FEED_TABLE_NAME');
    expect(build).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('検証後に依存を組み立てて runCollection を呼ぶ', async () => {
    const deps = { marker: 1 };
    const run = vi.fn(async () => undefined);
    const build = vi.fn(() => deps as never);
    const handler = createHandler({ env: validEnv, run, buildDeps: build });
    await handler();
    expect(build).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith(deps);
  });
});
