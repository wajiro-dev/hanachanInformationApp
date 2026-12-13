import { describe, expect, it } from 'vitest';
import {
  DELIVERY_RETENTION_DAYS,
  EVENT_RETENTION_DAYS,
  IN_RUN_RETRY_DELAYS_MS,
  LEASE_MS,
  MAX_SENDS_PER_RUN,
  MAX_TOTAL_ATTEMPTS,
  STALE_AFTER_MS,
  eventIdFor,
} from '../../src/notification/policy.js';

describe('notification policy', () => {
  it('defines the agreed constants', () => {
    expect(EVENT_RETENTION_DAYS).toBe(90);
    expect(DELIVERY_RETENTION_DAYS).toBe(90);
    expect(STALE_AFTER_MS).toBe(48 * 3600 * 1000);
    expect(IN_RUN_RETRY_DELAYS_MS).toEqual([5000, 30000]);
    expect(MAX_TOTAL_ATTEMPTS).toBe(6);
    expect(LEASE_MS).toBe(600_000);
    expect(MAX_SENDS_PER_RUN).toBe(200);
  });

  it('derives stable event ids', () => {
    const a = eventIdFor('news', 'https://example.com/a', '2026-12-01');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(eventIdFor('news', 'https://example.com/a', '2026-12-02')).toBe(a);
    expect(eventIdFor('news', 'https://example.com/b', '2026-12-01')).not.toBe(a);
  });

  it('includes the date for schedule events', () => {
    const d1 = eventIdFor('schedule', 'https://example.com/s', '2026-12-01');
    expect(eventIdFor('schedule', 'https://example.com/s', '2026-12-01')).toBe(d1);
    expect(eventIdFor('schedule', 'https://example.com/s', '2026-12-02')).not.toBe(d1);
  });
});
