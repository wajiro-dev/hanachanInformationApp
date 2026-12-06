const TARGET_NAMES: ReadonlySet<string> = new Set(['大場花菜', '=LOVE']);
const MARK = '※';
const SEPARATORS = /[、,・/\s]+/u;

/** 対象表記の判定。最初の「※」より後ろのみを見る。「※」がなければ対象。 */
export function isTargetTitle(title: string): boolean {
  const normalized = title.normalize('NFKC');
  const index = normalized.indexOf(MARK);
  if (index < 0) return true;
  const tokens = normalized
    .slice(index + MARK.length)
    .split(SEPARATORS)
    .filter((t) => t.length > 0);
  return tokens.some((t) => TARGET_NAMES.has(t));
}
