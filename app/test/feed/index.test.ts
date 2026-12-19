import { describe, expect, it } from 'vitest';
import {
  buildViewModel,
  createFeedReader,
  formatJstDateTime,
  isOfficialDetailUrl,
  todayJst,
  type FeedViewModel,
} from '../../src/feed/index.js';

describe('feed public interface', () => {
  it('exposes the read-side helpers for other modules', () => {
    expect(typeof createFeedReader('ap-northeast-1', 'table').readSnapshot).toBe('function');
    expect(isOfficialDetailUrl('https://example.com/x')).toBe(false);
    expect(todayJst(new Date('2026-12-12T20:00:00Z'))).toBe('2026-12-13');
  });

  it('exposes the view-model selection used by the pages', () => {
    const model: FeedViewModel = buildViewModel(
      { mode: 'disabled', items: [], sources: [] },
      'news',
      new Date('2026-12-12T20:00:00Z'),
    );
    expect(model.kind).toBe('disabled');
    expect(typeof formatJstDateTime).toBe('function');
  });
});
