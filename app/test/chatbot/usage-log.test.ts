import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logging/logger.js';
import {
  USAGE_LOG_EVENT,
  logUsage,
  type UsageLogEntry,
  type UsageOutcome,
} from '../../src/chatbot/usage-log.js';

const OUTCOMES: readonly UsageOutcome[] = [
  'success',
  'blocked',
  'timeout',
  'failed',
  'limited',
  'unavailable',
  'disabled',
  'invalid',
];

function capture() {
  const lines: string[] = [];
  const logger = createLogger(
    { stage: 'test', connectionMode: 'local', logLevel: 'info' } as never,
    { write: (s: string) => void lines.push(s) } as never,
  );
  return {
    logger,
    lines,
    records: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

const FIXED_KEYS = [
  'event',
  'inputTokens',
  'latencyMs',
  'level',
  'limitScope',
  'mode',
  'outcome',
  'outputTokens',
  'stage',
  'time',
  'userId',
];

describe('logUsage', () => {
  it('emits exactly one info record named chat.request.finished', () => {
    const c = capture();
    logUsage(c.logger, { outcome: 'success', userId: 'u1', latencyMs: 12 });
    const [r] = c.records();
    expect(c.lines).toHaveLength(1);
    expect(r).toMatchObject({
      level: 'info',
      event: USAGE_LOG_EVENT,
      outcome: 'success',
      userId: 'u1',
      latencyMs: 12,
    });
    expect(USAGE_LOG_EVENT).toBe('chat.request.finished');
  });

  it('keeps token counts as numbers and the limit scope', () => {
    const c = capture();
    logUsage(c.logger, {
      outcome: 'limited',
      userId: 'u1',
      latencyMs: 3,
      inputTokens: 100,
      outputTokens: 50,
      limitScope: 'hour',
    });
    expect(c.records()[0]).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      limitScope: 'hour',
    });
  });

  it('only outputs fixed keys, even if extra properties are smuggled in', () => {
    const c = capture();
    const smuggled = {
      outcome: 'failed',
      userId: 'u1',
      latencyMs: 1,
      question: 'Q-SECRET',
      answer: 'A-SECRET',
      history: [{ role: 'user', text: 'H-SECRET' }],
      error: new Error('E-SECRET'),
      message: 'M-SECRET',
    } as unknown as UsageLogEntry;
    logUsage(c.logger, smuggled);
    const keys = Object.keys(c.records()[0]!).sort();
    expect(keys.every((k) => FIXED_KEYS.includes(k))).toBe(true);
    expect(c.lines[0]).not.toMatch(/SECRET/);
  });

  it.each(OUTCOMES)('never contains question/answer strings for outcome %s', (outcome) => {
    const c = capture();
    const entry = {
      outcome,
      userId: 'u1',
      latencyMs: 5,
      question: '推しの誕生日は?',
      answer: '回答本文です',
    } as unknown as UsageLogEntry;
    logUsage(c.logger, entry);
    expect(c.lines[0]).not.toContain('推しの誕生日');
    expect(c.lines[0]).not.toContain('回答本文');
    expect(c.records()[0]!.outcome).toBe(outcome);
  });

  it('does not throw when the logger fails', () => {
    const broken = {
      info: () => {
        throw new Error('boom');
      },
    } as never;
    expect(() => logUsage(broken, { outcome: 'success', userId: 'u', latencyMs: 0 })).not.toThrow();
  });
});
