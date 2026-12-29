import { describe, expect, it } from 'vitest';
import { createMemoryUsageLimiter } from '../../src/chatbot/memory-limiter.js';
import { usageLimiterDefinition } from '../../src/chatbot/limiter.js';
import { DEFAULT_CHAT_LIMITS, type ChatLimits } from '../../src/chatbot/types.js';

const limits = (over: Partial<ChatLimits> = {}): ChatLimits => ({
  ...DEFAULT_CHAT_LIMITS,
  perUserPerHour: 2,
  perUserPerDay: 5,
  globalPerDay: 8,
  ...over,
});

// 2026-06-10T03:20:00Z = JST 12:20
const T0 = new Date('2026-06-10T03:20:00Z');

describe('memory usage limiter', () => {
  it('admits up to the hourly limit and then rejects with the hour scope', async () => {
    const l = createMemoryUsageLimiter();
    expect(await l.admit('u1', T0, limits())).toEqual({ kind: 'admitted' });
    expect(await l.admit('u1', T0, limits())).toEqual({ kind: 'admitted' });
    // 次の UTC 時の区切り(04:00)まで 40 分
    expect(await l.admit('u1', T0, limits())).toEqual({
      kind: 'user_limited',
      scope: 'hour',
      retryAfterSeconds: 40 * 60,
    });
  });

  it('reports the day scope with seconds until the next JST midnight', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ perUserPerHour: 100, perUserPerDay: 1 });
    await l.admit('u1', T0, lim);
    // JST 24:00 = UTC 15:00。03:20 から 11 時間 40 分
    expect(await l.admit('u1', T0, lim)).toEqual({
      kind: 'user_limited',
      scope: 'day',
      retryAfterSeconds: (11 * 60 + 40) * 60,
    });
  });

  it('reports global limit when users are fine', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ globalPerDay: 2 });
    await l.admit('a', T0, lim);
    await l.admit('b', T0, lim);
    expect(await l.admit('c', T0, lim)).toEqual({
      kind: 'global_limited',
      retryAfterSeconds: (11 * 60 + 40) * 60,
    });
  });

  it('prefers user limits over the global limit', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ perUserPerHour: 1, globalPerDay: 1 });
    await l.admit('a', T0, lim);
    expect(await l.admit('a', T0, lim)).toMatchObject({ kind: 'user_limited', scope: 'hour' });
  });

  it('consumes nothing when any counter is at its limit', async () => {
    const l = createMemoryUsageLimiter();
    // u1 を時間枠の上限にする(全体は 2 消費)
    const lim = limits({ perUserPerHour: 2, globalPerDay: 3 });
    await l.admit('u1', T0, lim);
    await l.admit('u1', T0, lim);
    // 拒否を繰り返しても全体は消費されない
    for (let i = 0; i < 5; i++) {
      expect((await l.admit('u1', T0, lim)).kind).toBe('user_limited');
    }
    expect(await l.admit('u2', T0, lim)).toEqual({ kind: 'admitted' });
    expect((await l.admit('u3', T0, lim)).kind).toBe('global_limited');
  });

  it('does not consume user counters when the global limit rejects', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ perUserPerHour: 1, globalPerDay: 1 });
    await l.admit('a', T0, lim);
    expect((await l.admit('b', T0, lim)).kind).toBe('global_limited');
    // 全体の上限を引き上げれば b はまだ 1 回使える
    expect(await l.admit('b', T0, { ...lim, globalPerDay: 5 })).toEqual({ kind: 'admitted' });
  });

  it('resets the hour counter at the next UTC hour', async () => {
    const l = createMemoryUsageLimiter();
    await l.admit('u1', T0, limits());
    await l.admit('u1', T0, limits());
    const next = new Date('2026-06-10T04:00:00Z');
    expect(await l.admit('u1', new Date(next.getTime() - 1), limits())).toMatchObject({
      kind: 'user_limited',
    });
    expect(await l.admit('u1', next, limits())).toEqual({ kind: 'admitted' });
  });

  it('resets day counters at JST midnight (UTC 15:00)', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ perUserPerHour: 100, perUserPerDay: 1, globalPerDay: 1 });
    const before = new Date('2026-06-10T14:59:59Z');
    await l.admit('u1', before, lim);
    expect((await l.admit('u1', before, lim)).kind).toBe('user_limited');
    expect(await l.admit('u1', new Date('2026-06-10T15:00:00Z'), lim)).toEqual({
      kind: 'admitted',
    });
  });

  it('never exceeds the limit under concurrent calls', async () => {
    const l = createMemoryUsageLimiter();
    const lim = limits({ perUserPerHour: 3, perUserPerDay: 10, globalPerDay: 10 });
    const results = await Promise.all(Array.from({ length: 20 }, () => l.admit('u1', T0, lim)));
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(3);
    const g = await Promise.all(
      Array.from({ length: 30 }, (_, i) => l.admit(`x${i}`, T0, { ...lim, globalPerDay: 4 })),
    );
    expect(g.filter((r) => r.kind === 'admitted')).toHaveLength(1);
  });
});

describe('usageLimiterDefinition', () => {
  it('has a name and creates a working limiter locally', async () => {
    expect(usageLimiterDefinition.name).toBe('usage-limiter');
    const l = usageLimiterDefinition.createLocal({} as never);
    expect(await l.admit('u', T0, limits())).toEqual({ kind: 'admitted' });
  });

  it('fails explicitly for AWS until the DynamoDB implementation exists', () => {
    expect(() => usageLimiterDefinition.createAws({} as never, {} as never)).toThrow(Error);
  });
});
