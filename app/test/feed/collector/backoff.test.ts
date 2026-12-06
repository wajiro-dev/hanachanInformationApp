import { describe, expect, it } from 'vitest';
import { nextAttemptAt } from '../../../src/feed/collector/backoff.js';
import { BACKOFF_MAX_MS } from '../../../src/feed/policy.js';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-01-01T00:00:00.000Z');
const BASE = 6 * HOUR - 5 * 60 * 1000;

describe('nextAttemptAt', () => {
  it('失敗回数ごとに間隔が倍々に広がる', () => {
    const base = 1 * HOUR;
    expect(nextAttemptAt(NOW, 1, base)).toBe(new Date(NOW.getTime() + 2 * HOUR).toISOString());
    expect(nextAttemptAt(NOW, 2, base)).toBe(new Date(NOW.getTime() + 4 * HOUR).toISOString());
    expect(nextAttemptAt(NOW, 3, base)).toBe(new Date(NOW.getTime() + 8 * HOUR).toISOString());
    expect(nextAttemptAt(NOW, 4, base)).toBe(new Date(NOW.getTime() + 16 * HOUR).toISOString());
  });

  it('24時間を上限とする', () => {
    const cap = new Date(NOW.getTime() + BACKOFF_MAX_MS).toISOString();
    expect(nextAttemptAt(NOW, 5, HOUR)).toBe(cap);
    expect(nextAttemptAt(NOW, 1, BASE)).toBe(new Date(NOW.getTime() + 2 * BASE).toISOString());
    expect(nextAttemptAt(NOW, 2, BASE)).toBe(new Date(NOW.getTime() + 4 * BASE).toISOString());
    expect(nextAttemptAt(NOW, 3, BASE)).toBe(cap);
  });

  it('失敗回数が極端に大きくてもオーバーフローせず上限になる', () => {
    const cap = new Date(NOW.getTime() + BACKOFF_MAX_MS).toISOString();
    expect(nextAttemptAt(NOW, 1000, HOUR)).toBe(cap);
    expect(nextAttemptAt(NOW, Number.MAX_SAFE_INTEGER, HOUR)).toBe(cap);
  });

  it('失敗回数が0以下なら間隔を縮めず基準間隔のままにする', () => {
    expect(nextAttemptAt(NOW, 0, HOUR)).toBe(new Date(NOW.getTime() + HOUR).toISOString());
    expect(nextAttemptAt(NOW, -3, HOUR)).toBe(new Date(NOW.getTime() + HOUR).toISOString());
  });
});
