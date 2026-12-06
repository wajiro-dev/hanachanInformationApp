import { describe, expect, it } from 'vitest';
import { formatJstDateTime, todayJst } from '../../src/feed/jst.js';

describe('todayJst', () => {
  it('returns the same date just before the UTC 15:00 boundary', () => {
    expect(todayJst(new Date('2026-05-10T14:59:59.999Z'))).toBe('2026-05-10');
  });

  it('rolls over to the next JST date at UTC 15:00', () => {
    expect(todayJst(new Date('2026-05-10T15:00:00.000Z'))).toBe('2026-05-11');
  });

  it('rolls over month ends', () => {
    expect(todayJst(new Date('2026-04-30T15:00:00.000Z'))).toBe('2026-05-01');
    expect(todayJst(new Date('2026-02-28T15:00:00.000Z'))).toBe('2026-03-01');
  });

  it('rolls over year ends and leap days', () => {
    expect(todayJst(new Date('2026-12-31T14:59:59.000Z'))).toBe('2026-12-31');
    expect(todayJst(new Date('2026-12-31T15:00:00.000Z'))).toBe('2027-01-01');
    expect(todayJst(new Date('2028-02-28T15:00:00.000Z'))).toBe('2028-02-29');
  });
});

describe('formatJstDateTime', () => {
  it('formats an ISO instant as JST YYYY-MM-DD HH:mm', () => {
    expect(formatJstDateTime('2026-05-10T15:00:00.000Z')).toBe('2026-05-11 00:00');
    expect(formatJstDateTime('2026-12-31T14:59:00Z')).toBe('2026-12-31 23:59');
  });

  it('returns the input unchanged when it is not a valid date', () => {
    expect(formatJstDateTime('not-a-date')).toBe('not-a-date');
  });
});
