import { describe, expect, it } from 'vitest';
import {
  ANSWER_DEADLINE_MS,
  DEFAULT_CHAT_LIMITS,
  MAX_HISTORY_MESSAGE_CHARS,
  MAX_HISTORY_TURNS,
  type ChatLimits,
  type ChatRuntimeParams,
  type ChatStreamEvent,
  type GroundingItem,
} from '../../src/chatbot/types.js';

describe('chat shared definitions', () => {
  it('defines the default limits (20 / 60 / 300 / 300 / 700)', () => {
    expect(DEFAULT_CHAT_LIMITS).toEqual({
      perUserPerHour: 20,
      perUserPerDay: 60,
      globalPerDay: 300,
      maxQuestionChars: 300,
      maxOutputTokens: 700,
    });
  });

  it('defines the history limits', () => {
    expect(MAX_HISTORY_TURNS).toBe(6);
    expect(MAX_HISTORY_MESSAGE_CHARS).toBe(1500);
  });

  it('defines the answer deadline as 25 seconds', () => {
    expect(ANSWER_DEADLINE_MS).toBe(25_000);
  });

  it('keeps default limits assignable to ChatLimits and immutable at runtime', () => {
    const limits: ChatLimits = DEFAULT_CHAT_LIMITS;
    expect(limits.perUserPerHour).toBeLessThanOrEqual(limits.perUserPerDay);
    expect(Object.isFrozen(DEFAULT_CHAT_LIMITS)).toBe(true);
  });

  it('keeps grounding items to metadata only (no body or image fields)', () => {
    const item: GroundingItem = {
      id: 'N1',
      source: 'news',
      title: 't',
      date: '2026-05-10',
      category: 'メディア',
      url: 'https://example.com/a',
    };
    expect(Object.keys(item).sort()).toEqual(['category', 'date', 'id', 'source', 'title', 'url']);
  });

  it('models stream events and runtime params', () => {
    const events: ChatStreamEvent[] = [
      { type: 'delta', text: 'a' },
      { type: 'done', sources: [], dataAsOf: {} },
      { type: 'error', kind: 'blocked', message: 'm' },
    ];
    const runtime: ChatRuntimeParams = { modelId: 'm', guardrailId: 'g', guardrailVersion: '1' };
    expect(events).toHaveLength(3);
    expect(runtime.guardrailVersion).toBe('1');
  });
});
