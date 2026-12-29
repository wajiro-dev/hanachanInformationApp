import { describe, expect, it, vi } from 'vitest';
import { preflight } from '../../src/chatbot/service.js';
import type { ChatServiceDeps } from '../../src/chatbot/service.js';
import type { AdmitResult } from '../../src/chatbot/limiter.js';
import type { ChatSettings } from '../../src/chatbot/settings.js';
import { DEFAULT_CHAT_LIMITS } from '../../src/chatbot/types.js';
import type { FeedSnapshot } from '../../src/feed/index.js';

const NOW = new Date('2026-05-10T03:00:00Z');
const AT = '2026-05-10T01:00:00Z';

const okSource = (source: 'news' | 'schedule') => ({
  source,
  status: 'ok' as const,
  lastAttemptAt: AT,
  lastSuccessAt: AT,
  consecutiveFailures: 0,
  nextAttemptAt: undefined,
});

const snapshotWithItems: FeedSnapshot = {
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
  sources: [okSource('news'), okSource('schedule')],
};
const emptySnapshot: FeedSnapshot = { mode: 'enabled', items: [], sources: [] };

interface Setup {
  readonly deps: ChatServiceDeps;
  readonly admit: ReturnType<typeof vi.fn>;
  readonly stream: ReturnType<typeof vi.fn>;
  readonly info: ReturnType<typeof vi.fn>;
}

function setup(
  options: {
    settings?: ChatSettings | Error;
    snapshot?: FeedSnapshot | Error;
    admit?: AdmitResult | Error;
  } = {},
): Setup {
  const settings = options.settings ?? { enabled: true, limits: DEFAULT_CHAT_LIMITS };
  const snapshot = options.snapshot ?? snapshotWithItems;
  const admitResult = options.admit ?? { kind: 'admitted' };
  const admit = vi.fn(async () => {
    if (admitResult instanceof Error) throw admitResult;
    return admitResult;
  });
  const stream = vi.fn();
  const info = vi.fn();
  const deps: ChatServiceDeps = {
    settings: {
      read: async () => {
        if (settings instanceof Error) throw settings;
        return settings;
      },
    },
    limiter: { admit },
    feed: {
      readSnapshot: async () => {
        if (snapshot instanceof Error) throw snapshot;
        return snapshot;
      },
    },
    gateway: { stream },
    logger: { info },
    now: () => NOW,
  };
  return { deps, admit, stream, info };
}

const BODY = { question: '最新のニュースは?', history: [] };

describe('preflight', () => {
  it('受付に成功すると検証済みの文脈を返し、モデルはまだ呼ばない', async () => {
    const s = setup();
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result.kind).toBe('admitted');
    if (result.kind !== 'admitted') return;
    expect(result.request.question).toBe('最新のニュースは?');
    expect(result.grounding.items).toHaveLength(1);
    expect(result.limits).toEqual(DEFAULT_CHAT_LIMITS);
    expect(s.admit).toHaveBeenCalledTimes(1);
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).not.toHaveBeenCalled();
  });

  it('無効のとき 503 disabled で、検証・根拠・受付に進まない', async () => {
    const s = setup({ settings: { enabled: false, limits: DEFAULT_CHAT_LIMITS } });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({
      kind: 'rejected',
      status: 503,
      rejection: { ok: false, error: { kind: 'disabled' } },
    });
    expect(s.admit).not.toHaveBeenCalled();
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'disabled', userId: 'u1' }),
    );
  });

  it('設定を読めないとき 503 unavailable', async () => {
    const s = setup({ settings: new Error('ssm') });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({ kind: 'rejected', status: 503 });
    expect(s.stream).not.toHaveBeenCalled();
  });

  it.each([
    ['空の質問', { question: '  ', history: [] }, 'invalid_input'],
    ['不正な形式', 'text', 'invalid_input'],
    [
      '長すぎる質問',
      { question: 'あ'.repeat(DEFAULT_CHAT_LIMITS.maxQuestionChars + 1) },
      'too_long',
    ],
  ])('入力不正(%s)のとき 400 で、受付とモデルに進まない', async (_name, body, kind) => {
    const s = setup();
    const result = await preflight(s.deps, { userId: 'u1', body });
    expect(result).toMatchObject({ kind: 'rejected', status: 400, rejection: { error: { kind } } });
    expect(s.admit).not.toHaveBeenCalled();
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'invalid' }));
  });

  it.each([
    ['項目なし', emptySnapshot],
    ['読み取りの失敗', new Error('dynamo')],
  ])('根拠を得られない(%s)とき 503 unavailable で、利用枠を消費しない', async (_name, snapshot) => {
    const s = setup({ snapshot });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({
      kind: 'rejected',
      status: 503,
      rejection: { error: { kind: 'unavailable' } },
    });
    expect(s.admit).not.toHaveBeenCalled();
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'unavailable' }));
  });

  it('ユーザーの上限のとき 429 と待ち時間を返す', async () => {
    const s = setup({ admit: { kind: 'user_limited', scope: 'hour', retryAfterSeconds: 120 } });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({
      kind: 'rejected',
      status: 429,
      rejection: { error: { kind: 'user_limited', retryAfterSeconds: 120 } },
    });
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'limited', limitScope: 'hour' }),
    );
  });

  it('全体の上限のとき 429 と待ち時間を返す', async () => {
    const s = setup({ admit: { kind: 'global_limited', retryAfterSeconds: 3600 } });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({
      kind: 'rejected',
      status: 429,
      rejection: { error: { kind: 'global_limited', retryAfterSeconds: 3600 } },
    });
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'limited', limitScope: 'global' }),
    );
  });

  it('受付の基盤が失敗したとき 503 unavailable', async () => {
    const s = setup({ admit: new Error('dynamo down') });
    const result = await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(result).toMatchObject({
      kind: 'rejected',
      status: 503,
      rejection: { error: { kind: 'unavailable' } },
    });
    expect(s.stream).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'unavailable' }));
  });

  it('利用ログに質問や履歴の内容を含めない', async () => {
    const s = setup({ admit: { kind: 'global_limited', retryAfterSeconds: 10 } });
    await preflight(s.deps, { userId: 'u1', body: BODY });
    expect(JSON.stringify(s.info.mock.calls)).not.toContain('最新のニュース');
  });
});
