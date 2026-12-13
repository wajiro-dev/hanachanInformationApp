import { describe, expect, it } from 'vitest';
import { composeMail } from '../../../src/notification/detector/mail.js';
import { event } from '../store-contract.js';

const input = (overrides = {}) => ({
  event: event('e1', {
    title: '新曲発表\n<script>alert(1)</script>',
    url: 'https://equal-love.jp/news/detail/12',
    category: 'MEDIA',
    date: '2026-12-13',
  }),
  siteBaseUrl: 'https://example.cloudfront.net/',
  unsubscribeToken: 'abc.def',
  operatorContact: 'ops@example.com',
  ...overrides,
});

describe('composeMail', () => {
  it('builds the subject with the kind and a single-line title', () => {
    const mail = composeMail(input());
    expect(mail.subject).toBe('【新着】新曲発表 <script>alert(1)</script>');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    const schedule = composeMail(
      input({ event: event('s', { source: 'schedule', title: 'LIVE' }) }),
    );
    expect(schedule.subject).toBe('【今日の予定】LIVE');
  });

  it('includes the four elements, links, disclaimer and contact in text and html', () => {
    const mail = composeMail(input());
    for (const body of [mail.text, mail.html]) {
      expect(body).toContain('2026-12-13');
      expect(body).toContain('MEDIA');
      expect(body).toContain('https://equal-love.jp/news/detail/12');
      expect(body).toContain('NEWS');
      expect(body).toContain('非公式');
      expect(body).toContain('equal-love.jp');
      expect(body).toContain('https://example.cloudfront.net/notifications');
      expect(body).toContain('https://example.cloudfront.net/unsubscribe?token=abc.def');
      expect(body).toContain('ops@example.com');
    }
    expect(mail.unsubscribeUrl).toBe('https://example.cloudfront.net/unsubscribe?token=abc.def');
  });

  it('labels schedule events as SCHEDULE', () => {
    const mail = composeMail(input({ event: event('s', { source: 'schedule' }) }));
    expect(mail.text).toContain('SCHEDULE');
  });

  it('escapes html from item fields', () => {
    const mail = composeMail(input());
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });

  it('url-encodes the token', () => {
    expect(composeMail(input({ unsubscribeToken: 'a b&c' })).unsubscribeUrl).toContain(
      'token=a%20b%26c',
    );
  });
});
