import { ALLOWED_HOST, isOfficialDetailUrl } from '../policy.js';
import type { ParsedItem, SourceKind } from '../types.js';

export interface ParseIssue {
  readonly reason:
    'missing_title' | 'missing_date' | 'invalid_date' | 'missing_link' | 'invalid_link';
  /** 診断用の短い文字列(本文は含めない) */
  readonly hint: string;
}

export interface ParseResult {
  readonly items: readonly ParsedItem[];
  readonly issues: readonly ParseIssue[];
}

export interface SourceAdapter {
  readonly kind: SourceKind;
  /** 取得するページ(policy.ts の定数) */
  readonly url: string;
  parse(html: string): ParseResult;
}

/** アダプタが HTML から取り出した未検証の4要素。 */
export interface RawItem {
  readonly title: string | undefined;
  /** `YYYY.MM.DD`(NEWS)または `YYYY-MM-DD`(SCHEDULE。`formatDateParts` で組み立てる) */
  readonly date: string | undefined;
  readonly category: string | undefined;
  /** `/news|schedule/detail/数字` の相対パス、または公式ホストの絶対 URL */
  readonly href: string | undefined;
}

export type BuildItemResult =
  | { readonly ok: true; readonly item: ParsedItem }
  | { readonly ok: false; readonly issue: ParseIssue };

export const MAX_HINT_LENGTH = 80;

const DATE_PATTERN = /^(\d{4})[.-](\d{2})[.-](\d{2})$/;
const RELATIVE_PATH_PATTERN = /^\/(?:news|schedule)\/detail\/\d+$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isRealDate(year: number, month: number, day: number): boolean {
  if (![year, month, day].every(Number.isInteger)) return false;
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (daysInMonth[month - 1] ?? 0);
}

/** 年・月・日の数値から `YYYY-MM-DD` を組み立てる(実在の検証は `buildItem` が行う)。 */
export function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function makeHint(label: string, value?: string): ParseIssue['hint'] {
  const compact = value === undefined ? '' : ` ${value.replace(/\s+/g, ' ').trim()}`;
  return `${label}${compact}`.slice(0, MAX_HINT_LENGTH);
}

function fail(reason: ParseIssue['reason'], hint: string): BuildItemResult {
  return { ok: false, issue: { reason, hint } };
}

function normalizeDate(raw: string): string | undefined {
  const match = DATE_PATTERN.exec(raw);
  if (match === null) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return isRealDate(year, month, day) ? formatDateParts(year, month, day) : undefined;
}

function toAbsoluteUrl(href: string, kind: SourceKind): string | undefined {
  const url = RELATIVE_PATH_PATTERN.test(href) ? `https://${ALLOWED_HOST}${href}` : href;
  return isOfficialDetailUrl(url, kind) ? url : undefined;
}

/** 未検証の4要素を検証し、`ParsedItem` か読み取り問題のどちらかを返す。 */
export function buildItem(kind: SourceKind, raw: RawItem): BuildItemResult {
  const title = raw.title?.trim() ?? '';
  if (title === '') return fail('missing_title', makeHint('title empty'));

  const rawDate = raw.date?.trim() ?? '';
  if (rawDate === '') return fail('missing_date', makeHint('date empty'));
  const date = normalizeDate(rawDate);
  if (date === undefined) return fail('invalid_date', makeHint('date', rawDate));

  const href = raw.href?.trim() ?? '';
  if (href === '') return fail('missing_link', makeHint('href empty'));
  const url = toAbsoluteUrl(href, kind);
  if (url === undefined) return fail('invalid_link', makeHint(`href(${kind})`, href));

  return { ok: true, item: { url, title, date, category: raw.category?.trim() ?? '' } };
}
