import { describe, expect, it } from 'vitest';
import { checkPostHeaders, validateChatRequest } from '../../src/chatbot/request-guard.js';
import {
  DEFAULT_CHAT_LIMITS,
  MAX_HISTORY_MESSAGE_CHARS,
  MAX_HISTORY_TURNS,
} from '../../src/chatbot/types.js';
import type { ChatMessage } from '../../src/chatbot/types.js';

const DIGEST = 'a'.repeat(64);
const limits = DEFAULT_CHAT_LIMITS;

const pairs = (n: number): ChatMessage[] =>
  Array.from({ length: n }, (_, i): ChatMessage[] => [
    { role: 'user', text: `q${i}` },
    { role: 'assistant', text: `a${i}` },
  ]).flat();

describe('checkPostHeaders', () => {
  it('JSON と 64 桁の 16 進ダイジェストなら通す', () => {
    expect(
      checkPostHeaders({ contentType: 'application/json; charset=utf-8', digest: DIGEST }),
    ).toBeUndefined();
  });

  it.each([
    [undefined, DIGEST],
    ['text/plain', DIGEST],
    ['application/x-www-form-urlencoded', DIGEST],
    ['application/json', undefined],
    ['application/json', 'a'.repeat(63)],
    ['application/json', 'g'.repeat(64)],
  ])('拒否する: %s / %s', (contentType, digest) => {
    const r = checkPostHeaders({ contentType, digest });
    expect(r?.ok).toBe(false);
    expect(r?.error.kind).toBe('forbidden');
  });
});

describe('validateChatRequest: 質問', () => {
  it('制御文字を除去し前後の空白を除く', () => {
    const r = validateChatRequest({ question: ' こん\u0000にち\u0007は\n', history: [] }, limits);
    expect(r).toEqual({ ok: true, request: { question: 'こんにちは', history: [] } });
  });

  it.each(['', '   ', '\u0000\u0001', '\u3000 \n'])('空・空白のみは invalid_input: %j', (q) => {
    const r = validateChatRequest({ question: q, history: [] }, limits);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('invalid_input');
  });

  it('上限ちょうどは通り、超えると too_long(制御文字は数えない)', () => {
    const max = limits.maxQuestionChars;
    expect(validateChatRequest({ question: 'あ'.repeat(max), history: [] }, limits).ok).toBe(true);
    expect(
      validateChatRequest({ question: `${'あ'.repeat(max)}\u0000\u0000`, history: [] }, limits).ok,
    ).toBe(true);
    const r = validateChatRequest({ question: 'あ'.repeat(max + 1), history: [] }, limits);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('too_long');
  });

  it('運営者設定の上限に従う', () => {
    const r = validateChatRequest(
      { question: 'あいう', history: [] },
      { ...limits, maxQuestionChars: 2 },
    );
    expect(r.ok).toBe(false);
  });

  it('型が不正な本文は invalid_input', () => {
    for (const body of [null, 'x', 1, {}, { question: 1 }, { question: 'a', history: 'x' }]) {
      const r = validateChatRequest(body, limits);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.kind).toBe('invalid_input');
    }
  });
});

describe('validateChatRequest: 履歴', () => {
  it('履歴の省略は空として扱う', () => {
    expect(validateChatRequest({ question: 'q' }, limits)).toEqual({
      ok: true,
      request: { question: 'q', history: [] },
    });
  });

  it('交互の履歴はそのまま通す', () => {
    const history = pairs(2);
    expect(validateChatRequest({ question: 'q', history }, limits)).toEqual({
      ok: true,
      request: { question: 'q', history },
    });
  });

  it.each([
    [
      'assistant 始まり',
      [
        { role: 'assistant', text: 'a' },
        { role: 'user', text: 'u' },
      ],
    ],
    [
      '同じ役割の連続',
      [
        { role: 'user', text: 'u' },
        { role: 'user', text: 'u2' },
      ],
    ],
    ['user で終わる', [{ role: 'user', text: 'u' }]],
    [
      '不明な役割',
      [
        { role: 'system', text: 'u' },
        { role: 'assistant', text: 'a' },
      ],
    ],
    [
      '空の発言',
      [
        { role: 'user', text: ' ' },
        { role: 'assistant', text: 'a' },
      ],
    ],
  ])('役割の並びが不正なら invalid_input: %s', (_name, history) => {
    const r = validateChatRequest({ question: 'q', history }, limits);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('invalid_input');
  });

  it('上限を超える履歴は新しい側の往復だけ残す(拒否しない)', () => {
    const history = pairs(MAX_HISTORY_TURNS + 3);
    const r = validateChatRequest({ question: 'q', history }, limits);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.request.history).toHaveLength(MAX_HISTORY_TURNS * 2);
      expect(r.request.history[0]).toEqual({ role: 'user', text: 'q3' });
      expect(r.request.history.at(-1)).toEqual({
        role: 'assistant',
        text: `a${MAX_HISTORY_TURNS + 2}`,
      });
    }
  });

  it('長すぎる1件は先頭から切り詰める', () => {
    const long = 'あ'.repeat(MAX_HISTORY_MESSAGE_CHARS + 500);
    const history: ChatMessage[] = [
      { role: 'user', text: 'u' },
      { role: 'assistant', text: long },
    ];
    const r = validateChatRequest({ question: 'q', history }, limits);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.request.history[1]?.text).toBe('あ'.repeat(MAX_HISTORY_MESSAGE_CHARS));
  });
});
