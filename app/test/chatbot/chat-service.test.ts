import { describe, expect, it, vi } from 'vitest';
import { createChatService } from '../../src/chatbot/service.js';
import type { ChatServiceDeps } from '../../src/chatbot/service.js';
import { ModelError } from '../../src/chatbot/model-gateway.js';
import type { ModelChunk, ModelInput } from '../../src/chatbot/model-gateway.js';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import type { ChatStreamEvent } from '../../src/chatbot/types.js';
import type { FeedSnapshot } from '../../src/feed/index.js';

const NOW = new Date('2026-05-10T03:00:00Z');
const AT = '2026-05-10T01:00:00Z';
const ok = (source: 'news' | 'schedule') => ({
  source,
  status: 'ok' as const,
  lastAttemptAt: AT,
  lastSuccessAt: AT,
  consecutiveFailures: 0,
  nextAttemptAt: undefined,
});
const snapshot: FeedSnapshot = {
  mode: 'enabled',
  items: [
    {
      url: 'https://equal-love.jp/news/detail/0001',
      title: 'タイトル',
      date: '2026-05-09',
      category: 'メディア',
      source: 'news',
      firstSeenAt: AT,
      lastSeenAt: AT,
    },
  ],
  sources: [ok('news'), ok('schedule')],
};
const QUESTION = '秘密の質問ABC';
const BODY = { question: QUESTION, history: [] };

type Script = (input: ModelInput, signal: AbortSignal) => AsyncIterable<ModelChunk>;

function setup(script: Script, extra: Partial<ChatServiceDeps> = {}) {
  const info = vi.fn();
  const stream = vi.fn(script);
  const deps: ChatServiceDeps = {
    settings: { read: async () => ({ enabled: true, limits: DEFAULT_CHAT_LIMITS }) },
    limiter: { admit: async () => ({ kind: 'admitted' }) },
    feed: { readSnapshot: async () => snapshot },
    gateway: { stream },
    logger: { info },
    now: () => NOW,
    ...extra,
  };
  return { service: createChatService(deps), info, stream };
}

async function run(
  service: ReturnType<typeof createChatService>,
  signal: AbortSignal = new AbortController().signal,
): Promise<ChatStreamEvent[]> {
  const outcome = await service.handle({ userId: 'u1', body: BODY, signal });
  if (outcome.kind !== 'stream') throw new Error('expected stream');
  const events: ChatStreamEvent[] = [];
  for await (const e of outcome.events) events.push(e);
  return events;
}

const text = (t: string): ModelChunk => ({ kind: 'text', text: t });
const end = (stop: 'complete' | 'max_tokens' | 'blocked' = 'complete'): ModelChunk => ({
  kind: 'end',
  stop,
  usage: { inputTokens: 10, outputTokens: 5 },
});

describe('createChatService', () => {
  it('受付前の拒否はモデルを呼ばず rejected を返す', async () => {
    const s = setup(async function* () {
      yield end();
    });
    const outcome = await s.service.handle({
      userId: 'u1',
      body: { question: '', history: [] },
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe('rejected');
    expect(s.stream).not.toHaveBeenCalled();
  });

  it('断片を delta で返し、最後に done を1回だけ返す(出典と取得日時つき)', async () => {
    const s = setup(async function* () {
      yield text('最新は ');
      yield text('[N1] です。[N9]');
      yield end();
    });
    const events = await run(s.service);
    expect(events.map((e) => e.type)).toEqual(['delta', 'delta', 'done']);
    const done = events[2];
    expect(done).toEqual({
      type: 'done',
      sources: [
        { title: 'タイトル', url: 'https://equal-love.jp/news/detail/0001', date: '2026-05-09' },
      ],
      dataAsOf: expect.objectContaining({ news: expect.any(String) }),
    });
    expect(s.info).toHaveBeenCalledTimes(1);
    expect(s.info.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'success',
      inputTokens: 10,
      outputTokens: 5,
    });
  });

  it('プロンプトに質問と最大出力トークンが渡る', async () => {
    const s = setup(async function* () {
      yield end('max_tokens');
    });
    const events = await run(s.service);
    expect(events.at(-1)?.type).toBe('done');
    const input = s.stream.mock.calls[0]?.[0] as ModelInput;
    expect(input.messages.at(-1)).toEqual({ role: 'user', text: QUESTION });
    expect(input.maxOutputTokens).toBe(DEFAULT_CHAT_LIMITS.maxOutputTokens);
  });

  it('ガードレールの介入は delta の後に error(blocked) で終わる', async () => {
    const s = setup(async function* () {
      yield text('途中');
      yield end('blocked');
    });
    const events = await run(s.service);
    expect(events.map((e) => e.type)).toEqual(['delta', 'error']);
    expect(events[1]).toMatchObject({ type: 'error', kind: 'blocked' });
    expect(s.info).toHaveBeenCalledTimes(1);
    expect(s.info.mock.calls[0]?.[0]).toMatchObject({ outcome: 'blocked', outputTokens: 5 });
  });

  it('モデルの失敗は error(failed)、タイムアウト種別は error(timeout)', async () => {
    for (const [kind, expected] of [
      ['unavailable', 'failed'],
      ['throttled', 'failed'],
      ['timeout', 'timeout'],
    ] as const) {
      const s = setup(async function* () {
        yield text('途中');
        throw new ModelError(kind);
      });
      const events = await run(s.service);
      expect(events.map((e) => e.type)).toEqual(['delta', 'error']);
      expect(events[1]).toMatchObject({ kind: expected });
      expect(s.info).toHaveBeenCalledTimes(1);
      expect(s.info.mock.calls[0]?.[0]).toMatchObject({ outcome: expected });
    }
  });

  it('end を返さずに止まった(中止でも期限でもない)ときは failed', async () => {
    const s = setup(async function* () {
      yield text('途中');
    });
    const events = await run(s.service);
    expect(events.at(-1)).toMatchObject({ type: 'error', kind: 'failed' });
  });

  it('期限を超えると、モデルが止まらなくても error(timeout) で終わり、モデルを中止する', async () => {
    let fire: () => void = () => {};
    let modelSignal: AbortSignal | undefined;
    const cancel = vi.fn();
    const s = setup(
      async function* (_i, signal) {
        modelSignal = signal;
        yield text('途中');
        await new Promise(() => {}); // 信号を無視して止まる
      },
      {
        deadlineMs: 25_000,
        setTimer: (cb, ms) => {
          expect(ms).toBe(25_000);
          fire = cb;
          return cancel;
        },
      },
    );
    const outcome = await s.service.handle({
      userId: 'u1',
      body: BODY,
      signal: new AbortController().signal,
    });
    if (outcome.kind !== 'stream') throw new Error('stream expected');
    const events: ChatStreamEvent[] = [];
    for await (const e of outcome.events) {
      events.push(e);
      if (e.type === 'delta') fire();
    }
    expect(events.map((e) => e.type)).toEqual(['delta', 'error']);
    expect(events[1]).toMatchObject({ kind: 'timeout' });
    expect(modelSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledTimes(1);
    expect(s.info.mock.calls[0]?.[0]).toMatchObject({ outcome: 'timeout' });
  });

  it('呼び出し元の切断でモデルを中止し、イベントを返さずログを1件残す', async () => {
    const caller = new AbortController();
    let modelSignal: AbortSignal | undefined;
    const s = setup(async function* (_i, signal) {
      modelSignal = signal;
      yield text('途中');
      await new Promise(() => {});
    });
    const outcome = await s.service.handle({ userId: 'u1', body: BODY, signal: caller.signal });
    if (outcome.kind !== 'stream') throw new Error('stream expected');
    const events: ChatStreamEvent[] = [];
    for await (const e of outcome.events) {
      events.push(e);
      caller.abort();
    }
    expect(events.map((e) => e.type)).toEqual(['delta']);
    expect(modelSignal?.aborted).toBe(true);
    expect(s.info).toHaveBeenCalledTimes(1);
    expect(s.info.mock.calls[0]?.[0]).toMatchObject({ outcome: 'aborted' });
  });

  it('生成前に切断済みならモデルを呼ばない', async () => {
    const caller = new AbortController();
    caller.abort();
    const s = setup(async function* () {
      yield end();
    });
    const events = await run(s.service, caller.signal);
    expect(events).toEqual([]);
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledTimes(1);
  });

  it('ログに質問・回答・出典が含まれない', async () => {
    const s = setup(async function* () {
      yield text('回答本文XYZ [N1]');
      yield end();
    });
    await run(s.service);
    const logged = JSON.stringify(s.info.mock.calls);
    expect(logged).not.toContain(QUESTION);
    expect(logged).not.toContain('回答本文XYZ');
    expect(logged).not.toContain('タイトル');
  });
});
