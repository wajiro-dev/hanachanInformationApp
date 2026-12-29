import type { ChatStreamEvent } from './types.js';

/** 1イベントを1行の JSON(末尾は改行)にする。JSON.stringify は改行を含めないので1行1件になる。 */
export function encodeEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/** イベント列を NDJSON のバイト列に逐次変換する。受け取るたびに1件ずつ送り出す。 */
export function encodeEventStream(
  events: AsyncIterable<ChatStreamEvent>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = events[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done === true) controller.close();
        else controller.enqueue(encoder.encode(encodeEvent(next.value)));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}
