import { createHash } from 'node:crypto';
import type { NotificationSource } from './types.js';

export const EVENT_RETENTION_DAYS = 90;
export const DELIVERY_RETENTION_DAYS = 90;
export const STALE_AFTER_MS = 48 * 60 * 60 * 1000;
export const IN_RUN_RETRY_DELAYS_MS: readonly number[] = [5_000, 30_000];
export const IN_RUN_MAX_ATTEMPTS = 3;
export const MAX_TOTAL_ATTEMPTS = 6;
export const LEASE_MS = 10 * 60 * 1000;
export const MAX_SENDS_PER_RUN = 200;
export const DEFAULT_SEND_INTERVAL_MS = 1000;

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

export function eventIdFor(source: NotificationSource, url: string, date: string): string {
  return sha256Hex(source === 'news' ? url : `${url}#${date}`);
}
