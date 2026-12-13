import { describe, expect, it } from 'vitest';
import { createFeedReader, isOfficialDetailUrl, todayJst } from '../../src/feed/index.js';

describe('feed public interface', () => {
  it('exposes the read-side helpers for other modules', () => {
    expect(typeof createFeedReader('ap-northeast-1', 'table').readSnapshot).toBe('function');
    expect(isOfficialDetailUrl('https://example.com/x')).toBe(false);
    expect(todayJst(new Date('2026-12-12T20:00:00Z'))).toBe('2026-12-13');
  });
});
