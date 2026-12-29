// 回答に引用された根拠の項目から、出典を抽出する(副作用なし)。
import { isOfficialDetailUrl } from '../feed/index.js';
import type { Grounding } from './grounding.js';
import type { ChatSource } from './types.js';

const CITATION_PATTERN = /\[(N\d+)\]/g;

/**
 * 回答全文の `[N数字]` を重複なく出現順に集め、根拠の項目に対応づける。
 * 存在しない識別子と、公式の詳細ページの URL として検証できない項目は含めない。
 */
export function extractSources(answer: string, grounding: Grounding): readonly ChatSource[] {
  const byId = new Map(grounding.items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const sources: ChatSource[] = [];
  for (const match of answer.matchAll(CITATION_PATTERN)) {
    const id = match[1];
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    const item = byId.get(id);
    if (item === undefined || !isOfficialDetailUrl(item.url, item.source)) continue;
    sources.push({ title: item.title, url: item.url, date: item.date });
  }
  return sources;
}
