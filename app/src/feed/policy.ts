import type { SourceKind } from './types.js';

export const ALLOWED_HOST = 'equal-love.jp';

export const SOURCE_URLS: Readonly<Record<SourceKind, string>> = {
  news: `https://${ALLOWED_HOST}/news`,
  schedule: `https://${ALLOWED_HOST}/schedule`,
};

export const MAX_DISPLAY_ITEMS = 30;
export const RETENTION_DAYS = 30;
export const MIN_ATTEMPT_GAP_MS = 6 * 60 * 60 * 1000 - 5 * 60 * 1000;
export const BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

const DETAIL_URL_PATTERN = new RegExp(
  `^https://${ALLOWED_HOST.replace('.', '\\.')}/(news|schedule)/detail/\\d+$`,
);

export function isOfficialDetailUrl(url: string, kind?: SourceKind): boolean {
  const match = DETAIL_URL_PATTERN.exec(url);
  if (match === null) return false;
  return kind === undefined || match[1] === kind;
}
