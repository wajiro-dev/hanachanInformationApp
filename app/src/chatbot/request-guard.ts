// POST の防御と入力の検証(副作用なし)。
import { z } from 'zod';
import { MAX_HISTORY_MESSAGE_CHARS, MAX_HISTORY_TURNS } from './types.js';
import type {
  ChatLimits,
  ChatMessage,
  ChatRejection,
  ChatRequest,
  RejectionKind,
} from './types.js';

const SHA256_HEX = /^[0-9a-f]{64}$/i;
// 改行とタブ以外の制御文字(C0、DEL、C1)。
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

export type ChatValidation = { readonly ok: true; readonly request: ChatRequest } | ChatRejection;

const reject = (kind: RejectionKind, message: string): ChatRejection => ({
  ok: false,
  error: { kind, message },
});

const invalidInput = (): ChatRejection =>
  reject('invalid_input', '質問を入力してください。入力内容を確認してもう一度お試しください。');

/**
 * Content-Type が JSON で、`x-amz-content-sha256` が 64 桁の 16 進であることを確かめる。
 * 満たさなければ `forbidden`(403)の拒否を返し、満たせば undefined を返す。
 */
export function checkPostHeaders(headers: {
  readonly contentType: string | undefined;
  readonly digest: string | undefined;
}): ChatRejection | undefined {
  const contentType = (headers.contentType ?? '').split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json' || !SHA256_HEX.test(headers.digest ?? '')) {
    return reject('forbidden', 'リクエストを受け付けられませんでした。');
  }
  return undefined;
}

const bodySchema = z.object({
  question: z.string(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() })).default([]),
});

const stripControlChars = (text: string): string => text.replace(CONTROL_CHARS, '');
const charCount = (text: string): number => Array.from(text).length;
const truncateChars = (text: string, max: number): string =>
  charCount(text) > max ? Array.from(text).slice(0, max).join('') : text;

/**
 * 履歴は user から始まり交互に並び、assistant で終わる(次の発言が質問=user になる)必要がある。
 * 直近 MAX_HISTORY_TURNS 往復だけを残し、1件が長すぎる場合は先頭から切り詰める。
 */
function normalizeHistory(history: readonly ChatMessage[]): readonly ChatMessage[] | undefined {
  if (history.length % 2 !== 0) return undefined;
  const alternating = history.every((m, i) => m.role === (i % 2 === 0 ? 'user' : 'assistant'));
  if (!alternating) return undefined;
  const recent = history.slice(-MAX_HISTORY_TURNS * 2);
  const cleaned: ChatMessage[] = [];
  for (const m of recent) {
    const text = truncateChars(stripControlChars(m.text), MAX_HISTORY_MESSAGE_CHARS);
    if (text.trim() === '') return undefined;
    cleaned.push({ role: m.role, text });
  }
  return cleaned;
}

/** 質問と履歴を検証し、型を絞った ChatRequest を返す。上限は運営者設定 `limits` による。 */
export function validateChatRequest(body: unknown, limits: ChatLimits): ChatValidation {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return invalidInput();

  const question = stripControlChars(parsed.data.question).trim();
  if (question === '') return invalidInput();
  if (charCount(question) > limits.maxQuestionChars) {
    return reject('too_long', `質問は${limits.maxQuestionChars}文字以内で入力してください。`);
  }

  const history = normalizeHistory(parsed.data.history);
  if (history === undefined) return invalidInput();

  return { ok: true, request: { question, history } };
}
