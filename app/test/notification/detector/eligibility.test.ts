import { describe, expect, it } from 'vitest';
import { selectRecipients } from '../../../src/notification/detector/eligibility.js';
import { event, subscriber } from '../store-contract.js';

const detected = event('e1', { detectedAt: '2026-12-13T07:00:00.000Z' });

describe('selectRecipients', () => {
  it('returns enabled, deliverable users who enabled before detection', () => {
    const ok = subscriber('ok', { enabledSince: '2026-12-13T06:59:59.000Z' });
    const exact = subscriber('exact', { enabledSince: '2026-12-13T07:00:00.000Z' });
    expect(selectRecipients(detected, [ok, exact]).map((s) => s.userId)).toEqual(['ok', 'exact']);
  });

  it('excludes OFF, blocked, and users who enabled after detection', () => {
    const off = subscriber('off', { enabled: false, enabledSince: '2026-12-01T00:00:00.000Z' });
    const blocked = subscriber('blocked', {
      deliverability: 'blocked',
      enabledSince: '2026-12-01T00:00:00.000Z',
    });
    const registeredLater = subscriber('late', { enabledSince: '2026-12-13T07:00:01.000Z' });
    expect(selectRecipients(detected, [off, blocked, registeredLater])).toEqual([]);
  });
});
