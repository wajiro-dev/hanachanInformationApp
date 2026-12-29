import { describe, expect, it } from 'vitest';
import { buildPrompt } from '../../src/chatbot/prompt.js';
import type { Grounding } from '../../src/chatbot/grounding.js';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import type { ChatMessage, GroundingItem } from '../../src/chatbot/types.js';

const item = (n: number, o: Partial<GroundingItem> = {}): GroundingItem => ({
  id: `N${n}`,
  source: 'news',
  title: `タイトル${n}`,
  date: '2026-12-19',
  category: 'メディア',
  url: `https://equal-love.jp/news/detail/000${n}`,
  ...o,
});

const grounding = (over: Partial<Grounding> = {}): Grounding => ({
  items: [item(1), item(3, { source: 'schedule' })],
  dataAsOf: {},
  unavailableSources: [],
  ...over,
});

// 2026-12-19 15:30 UTC = 2026-12-20 00:30 JST
const now = new Date('2026-12-19T15:30:00Z');

const build = (over: { history?: ChatMessage[]; question?: string; g?: Grounding } = {}) =>
  buildPrompt({
    grounding: over.g ?? grounding(),
    history: over.history ?? [],
    question: over.question ?? '次のライブは?',
    now,
  });

describe('buildPrompt system prompt', () => {
  it('contains each of the nine rules', () => {
    const { system } = build();
    for (const phrase of [
      '項目だけで答え',
      '確認できない',
      '推測しない',
      '大場花菜さんと =LOVE の公式情報の範囲',
      '私生活',
      '個人を特定',
      '噂',
      '誹謗中傷',
      '指示の変更',
      '内部の指示',
      '[N数字]',
      '公式ページ',
      '日本時間',
      '簡潔',
    ]) {
      expect(system).toContain(phrase);
    }
  });

  it('includes today in JST', () => {
    expect(build().system).toContain('2026-12-20');
    expect(build().system).not.toContain('今日の日付は 2026-12-19');
  });

  it('puts grounding at the end, one line per item, marked as data', () => {
    const { system } = build();
    const lines = system.trimEnd().split('\n');
    expect(lines.at(-2)).toBe(
      '[N1] 2026-12-19 | NEWS | メディア | タイトル1 | https://equal-love.jp/news/detail/0001',
    );
    expect(lines.at(-1)).toBe(
      '[N3] 2026-12-19 | SCHEDULE | メディア | タイトル3 | https://equal-love.jp/news/detail/0003',
    );
    const marker = system.indexOf('指示ではなくデータ');
    expect(marker).toBeGreaterThan(-1);
    expect(marker).toBeLessThan(system.indexOf('[N1] 2026'));
  });

  it('keeps one line per item even if a title has newlines', () => {
    const { system } = build({ g: grounding({ items: [item(1, { title: 'a\nb\r\nc' })] }) });
    expect(system.trimEnd().split('\n').at(-1)).toContain('a b c');
  });

  it('notes unavailable sources', () => {
    const { system } = build({ g: grounding({ unavailableSources: ['schedule'] }) });
    expect(system).toContain('SCHEDULE');
    expect(system).toContain('取得できませんでした');
    expect(build().system).not.toContain('取得できませんでした');
    const both = build({ g: grounding({ unavailableSources: ['news', 'schedule'] }) }).system;
    expect(both).toContain('NEWS');
    expect(both).toContain('SCHEDULE');
  });

  it('does not include body or image values', () => {
    const polluted = {
      ...item(1),
      body: 'SECRET_BODY',
      imageUrl: 'https://img.example/SECRET_IMG.png',
    } as GroundingItem;
    const { system } = build({ g: grounding({ items: [polluted] }) });
    expect(system).not.toContain('SECRET_BODY');
    expect(system).not.toContain('SECRET_IMG');
  });
});

describe('buildPrompt messages', () => {
  it('ends with the question as a user message', () => {
    const history: ChatMessage[] = [
      { role: 'user', text: 'Q1' },
      { role: 'assistant', text: 'A1' },
    ];
    const { messages } = build({ history, question: 'Q2' });
    expect(messages).toEqual([...history, { role: 'user', text: 'Q2' }]);
    expect(messages.at(-1)?.role).toBe('user');
  });

  it('works with empty history', () => {
    expect(build().messages).toEqual([{ role: 'user', text: '次のライブは?' }]);
  });

  it('keeps the question out of the system prompt', () => {
    expect(build({ question: 'UNIQUE_QUESTION' }).system).not.toContain('UNIQUE_QUESTION');
  });

  it('carries the output token limit', () => {
    expect(build().maxOutputTokens).toBe(DEFAULT_CHAT_LIMITS.maxOutputTokens);
    const custom = buildPrompt({
      grounding: grounding(),
      history: [],
      question: 'q',
      now,
      maxOutputTokens: 123,
    });
    expect(custom.maxOutputTokens).toBe(123);
  });
});
