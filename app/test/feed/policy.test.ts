import { describe, expect, it } from 'vitest';
import {
  ALLOWED_HOST,
  BACKOFF_MAX_MS,
  MAX_DISPLAY_ITEMS,
  MIN_ATTEMPT_GAP_MS,
  RETENTION_DAYS,
  SOURCE_URLS,
  isOfficialDetailUrl,
} from '../../src/feed/policy.js';

describe('policy constants', () => {
  it('defines the two official source URLs on the allowed host only', () => {
    expect(SOURCE_URLS).toEqual({
      news: 'https://equal-love.jp/news',
      schedule: 'https://equal-love.jp/schedule',
    });
    for (const url of Object.values(SOURCE_URLS)) {
      expect(new URL(url).hostname).toBe(ALLOWED_HOST);
    }
  });

  it('defines limits', () => {
    expect(MAX_DISPLAY_ITEMS).toBe(30);
    expect(RETENTION_DAYS).toBe(30);
    expect(MIN_ATTEMPT_GAP_MS).toBe(6 * 60 * 60 * 1000 - 5 * 60 * 1000);
    expect(BACKOFF_MAX_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('isOfficialDetailUrl', () => {
  it('accepts official news and schedule detail pages', () => {
    expect(isOfficialDetailUrl('https://equal-love.jp/news/detail/123')).toBe(true);
    expect(isOfficialDetailUrl('https://equal-love.jp/schedule/detail/4')).toBe(true);
  });

  it('accepts only the matching kind when one is given', () => {
    expect(isOfficialDetailUrl('https://equal-love.jp/news/detail/1', 'news')).toBe(true);
    expect(isOfficialDetailUrl('https://equal-love.jp/news/detail/1', 'schedule')).toBe(false);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://equal-love.jp/news/detail/1',
    'https://example.com/news/detail/1',
    'https://equal-love.jp.evil.example/news/detail/1',
    'https://user@equal-love.jp/news/detail/1',
    'https://equal-love.jp:8443/news/detail/1',
    'https://equal-love.jp/news/detail/abc',
    'https://equal-love.jp/news/detail/1/',
    'https://equal-love.jp/news/detail/1?x=1',
    'https://equal-love.jp/news/detail/1#a',
    'https://equal-love.jp/other/detail/1',
    '/news/detail/1',
    '',
  ])('rejects %s', (url) => {
    expect(isOfficialDetailUrl(url)).toBe(false);
  });
});
