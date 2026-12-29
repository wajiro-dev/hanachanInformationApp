// ローカル用の固定応答。AWS に接続せず、根拠の識別子を引用した応答を数回に分けて返す。
import type { ModelChunk, ModelGateway, ModelInput } from './model-gateway.js';

const GROUNDING_LINE = /^\[(N\d+)\] \d{4}-\d{2}-\d{2} \|/gm;

function citedIds(system: string): string[] {
  const ids: string[] = [];
  for (const match of system.matchAll(GROUNDING_LINE)) {
    if (match[1] !== undefined) ids.push(match[1]);
  }
  return ids;
}

function buildFixedAnswer(ids: readonly string[]): string[] {
  if (ids.length === 0) {
    return [
      'これはローカル用の固定応答です。',
      '根拠の項目が渡されていないため、',
      '引用はありません。',
    ];
  }
  return [
    'これはローカル用の固定応答です。',
    `最初の項目は [${ids[0]}] です。`,
    '詳細は公式ページをご確認ください。',
  ];
}

export function createLocalModelGateway(): ModelGateway {
  return {
    async *stream(input: ModelInput, signal: AbortSignal): AsyncIterable<ModelChunk> {
      const parts = buildFixedAnswer(citedIds(input.system));
      for (const text of parts) {
        if (signal.aborted) return;
        yield { kind: 'text', text };
        // 逐次配信になるよう、断片ごとにイベントループへ制御を戻す
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      if (signal.aborted) return;
      const outputTokens = parts.join('').length;
      yield {
        kind: 'end',
        stop: 'complete',
        usage: { inputTokens: input.system.length, outputTokens },
      };
    },
  };
}
