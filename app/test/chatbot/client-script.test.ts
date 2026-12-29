import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_CLIENT_SCRIPT_SOURCE,
  installChatClient,
  type ChatClientElement,
  type ChatClientEnv,
  type ChatClientResponse,
} from '../../src/chatbot/client-script.js';
import { CHAT_ELEMENT_IDS, CHAT_MESSAGES_PATH } from '../../src/chatbot/views/chat-page.js';
import { SOURCE_URLS } from '../../src/feed/policy.js';
import { MAX_HISTORY_MESSAGE_CHARS, MAX_HISTORY_TURNS } from '../../src/chatbot/types.js';

type Listener = (event: { preventDefault(): void }) => unknown;

class FakeElement implements ChatClientElement {
  private text: string | null = '';
  get textContent(): string | null {
    return this.text;
  }
  set textContent(value: string | null) {
    this.text = value;
    if (value === '') this.children.length = 0;
  }
  href?: string;
  target?: string;
  rel?: string;
  disabled = false;
  value = '';
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string | undefined> = {};
  readonly listeners: Record<string, Listener> = {};
  constructor(readonly tag = 'div') {}
  appendChild(child: ChatClientElement) {
    this.children.push(child as FakeElement);
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners[type] = listener;
  }
}

const encoder = new TextEncoder();

function ndjson(events: unknown[], split = 1): ChatClientResponse {
  const text = events.map((e) => `${JSON.stringify(e)}\n`).join('');
  const bytes = encoder.encode(text);
  const chunks: Uint8Array[] = [];
  const size = Math.max(1, Math.ceil(bytes.length / split));
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
  return streamOf(chunks, 'application/x-ndjson; charset=utf-8');
}

function streamOf(chunks: Uint8Array[], contentType: string): ChatClientResponse {
  let index = 0;
  return {
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    json: () => Promise.reject(new Error('not json')),
    body: {
      getReader: () => ({
        read: async () =>
          index < chunks.length ? { done: false, value: chunks[index++]! } : { done: true },
      }),
    },
  };
}

function unauthorized(): ChatClientResponse {
  return {
    status: 401,
    headers: { get: () => 'application/json; charset=UTF-8' },
    json: async () => ({ ok: false, error: { kind: 'unauthorized', message: 'x' } }),
    body: null,
  };
}

function rejection(kind: string, message = 'サーバーの文言'): ChatClientResponse {
  return {
    headers: { get: () => 'application/json; charset=UTF-8' },
    json: async () => ({ ok: false, error: { kind, message } }),
    body: null,
  };
}

const DONE = { type: 'done', sources: [], dataAsOf: {} };

function setup(
  respond: (call: number) => ChatClientResponse | Promise<ChatClientResponse>,
  maxQuestionChars = '10',
) {
  const els: Record<string, FakeElement> = {};
  for (const id of Object.values(CHAT_ELEMENT_IDS)) els[id] = new FakeElement();
  els[CHAT_ELEMENT_IDS.root]!.dataset.maxQuestionChars = maxQuestionChars;
  const calls: { url: string; init: Parameters<ChatClientEnv['fetch']>[1] }[] = [];
  const storageAccess = vi.fn();
  installChatClient({
    document: {
      getElementById: (id) => els[id] ?? null,
      createElement: (tag) => new FakeElement(tag),
    },
    fetch: vi.fn(async (url, init) => {
      calls.push({ url, init });
      return respond(calls.length);
    }),
    crypto: webcrypto as unknown as ChatClientEnv['crypto'],
  });
  const form = els[CHAT_ELEMENT_IDS.form]!;
  const input = els[CHAT_ELEMENT_IDS.input]!;
  const send = els[CHAT_ELEMENT_IDS.send]!;
  const clear = els[CHAT_ELEMENT_IDS.clear]!;
  const log = els[CHAT_ELEMENT_IDS.log]!;
  const status = els[CHAT_ELEMENT_IDS.status]!;
  const submit = (question: string) => {
    input.value = question;
    const preventDefault = vi.fn();
    const result = form.listeners.submit?.({ preventDefault });
    return { result: Promise.resolve(result), preventDefault };
  };
  const body = (n: number) =>
    JSON.parse(calls[n]!.init.body) as {
      question: string;
      history: { role: string; text: string }[];
    };
  return { calls, input, send, clear, log, status, submit, body, storageAccess };
}

describe('installChatClient', () => {
  it('rejects an empty question without sending', async () => {
    const t = setup(() => ndjson([DONE]));
    const { result, preventDefault } = t.submit('   ');
    await result;
    expect(preventDefault).toHaveBeenCalled();
    expect(t.calls).toHaveLength(0);
    expect(t.status.textContent).toContain('質問を入力してください');
    expect(t.log.children).toHaveLength(0);
  });

  it('rejects a question over the limit (counted in characters) without sending', async () => {
    const t = setup(() => ndjson([DONE]), '5');
    await t.submit('あいうえおか').result;
    expect(t.calls).toHaveLength(0);
    expect(t.status.textContent).toContain('5文字以内');
    await t.submit('あいうえお').result;
    expect(t.calls).toHaveLength(1);
  });

  it('posts JSON with the SHA-256 of the exact body', async () => {
    const t = setup(() => ndjson([{ type: 'delta', text: 'はい' }, DONE]));
    await t.submit(' こんにちは ').result;
    const call = t.calls[0]!;
    expect(call.url).toBe(CHAT_MESSAGES_PATH);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers['content-type']).toBe('application/json');
    expect(call.init.headers['x-amz-content-sha256']).toBe(
      createHash('sha256').update(call.init.body).digest('hex'),
    );
    expect(JSON.parse(call.init.body)).toEqual({ question: 'こんにちは', history: [] });
  });

  it('renders the question and re-renders the whole received text per delta', async () => {
    const renders: string[] = [];
    const t = setup(() =>
      ndjson(
        [
          { type: 'delta', text: '最新の' },
          { type: 'delta', text: 'NEWS[N1]です。' },
          { type: 'delta', text: '詳細は[N' },
          DONE,
        ],
        7,
      ),
    );
    const originalAppend = t.log.appendChild.bind(t.log);
    t.log.appendChild = (child) => {
      originalAppend(child);
      const el = child as FakeElement;
      if (el.dataset.role === 'assistant') {
        let value = el.textContent;
        Object.defineProperty(el, 'textContent', {
          get: () => value,
          set: (v: string) => {
            value = v;
            renders.push(v);
          },
        });
      }
    };
    await t.submit('ニュース').result;
    expect(t.log.children.map((c) => [c.dataset.role, c.textContent])).toEqual([
      ['user', 'ニュース'],
      ['assistant', '最新のNEWSです。詳細は'],
    ]);
    expect(renders).toContain('最新の');
    expect(renders).toContain('最新のNEWSです。');
    expect(renders.some((r) => r.includes('[N'))).toBe(false);
    expect(t.input.value).toBe('');
  });

  it('disables the input and button while sending and ignores a second submit', async () => {
    let release: (r: ChatClientResponse) => void = () => undefined;
    const pending = new Promise<ChatClientResponse>((resolve) => {
      release = resolve;
    });
    const t = setup(() => pending);
    const first = t.submit('質問1');
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    expect(t.input.disabled).toBe(true);
    expect(t.send.disabled).toBe(true);
    expect(t.status.textContent).toContain('作成');
    await t.submit('質問2').result;
    expect(t.calls).toHaveLength(1);
    release(ndjson([{ type: 'delta', text: 'a' }, DONE]));
    await first.result;
    expect(t.input.disabled).toBe(false);
    expect(t.send.disabled).toBe(false);
  });

  it.each([
    ['user_limited', '上限'],
    ['global_limited', '集中'],
    ['disabled', '利用できません'],
    ['too_long', '長すぎ'],
    ['invalid_input', '質問を入力'],
    ['forbidden', '再読み込み'],
    ['unavailable', '回答できません'],
  ])('shows a pre-acceptance rejection (%s) and re-enables the form', async (kind, fragment) => {
    const t = setup(() => rejection(kind));
    await t.submit('質問').result;
    expect(t.status.textContent).toContain(fragment);
    expect(t.log.children).toHaveLength(0);
    expect(t.input.value).toBe('質問');
    expect(t.input.disabled).toBe(false);
    expect(t.send.disabled).toBe(false);
  });

  it('falls back to the server message for an unknown rejection kind', async () => {
    const t = setup(() => rejection('something_new', '新しい拒否'));
    await t.submit('質問').result;
    expect(t.status.textContent).toBe('新しい拒否');
  });

  it('shows a generic message when the network fails', async () => {
    const t = setup(() => Promise.reject(new Error('offline')));
    await t.submit('質問').result;
    expect(t.status.textContent).toContain('通信に失敗');
    expect(t.input.disabled).toBe(false);
  });

  it('sends only the most recent turns and truncates long messages', async () => {
    const long = 'あ'.repeat(MAX_HISTORY_MESSAGE_CHARS + 50);
    const t = setup(
      (n) => ndjson([{ type: 'delta', text: n === 1 ? long : `答え${n}` }, DONE]),
      '1000',
    );
    const total = MAX_HISTORY_TURNS + 3;
    for (let i = 1; i <= total; i += 1) await t.submit(`質問${i}`).result;
    const last = t.body(total - 1);
    expect(last.history).toHaveLength(MAX_HISTORY_TURNS * 2);
    expect(last.history[0]).toEqual({ role: 'user', text: `質問${total - MAX_HISTORY_TURNS}` });
    expect(last.history.at(-1)).toEqual({ role: 'assistant', text: `答え${total - 1}` });
    expect(last.history.map((m) => m.role)).toEqual(
      Array.from({ length: MAX_HISTORY_TURNS * 2 }, (_, i) => (i % 2 === 0 ? 'user' : 'assistant')),
    );
    const second = t.body(1);
    expect(second.history[1]!.text).toHaveLength(MAX_HISTORY_MESSAGE_CHARS);
  });

  it('keeps context for the next request but not for turns that did not complete', async () => {
    const t = setup((n) =>
      n === 1
        ? ndjson([{ type: 'delta', text: '一回目[N2]' }, DONE])
        : n === 2
          ? ndjson([
              { type: 'delta', text: '途中' },
              { type: 'error', kind: 'failed', message: 'x' },
            ])
          : ndjson([DONE]),
    );
    await t.submit('一').result;
    await t.submit('二').result;
    await t.submit('三').result;
    expect(t.body(1).history).toEqual([
      { role: 'user', text: '一' },
      { role: 'assistant', text: '一回目' },
    ]);
    expect(t.body(2).history).toEqual(t.body(1).history);
  });

  it('never touches storage, cookies or the URL', async () => {
    const access = vi.fn();
    const trap = new Proxy({}, { get: access, set: () => (access(), true) });
    const global = globalThis as Record<string, unknown>;
    const saved = ['localStorage', 'sessionStorage', 'location'].map((k) => [k, global[k]]);
    for (const [key] of saved) {
      Object.defineProperty(globalThis, key as string, { value: trap, configurable: true });
    }
    try {
      const t = setup(() => ndjson([{ type: 'delta', text: 'a' }, DONE]));
      await t.submit('質問').result;
      await t.submit('質問2').result;
    } finally {
      for (const [key, value] of saved) {
        Object.defineProperty(globalThis, key as string, { value, configurable: true });
      }
    }
    expect(access).not.toHaveBeenCalled();
    expect(installChatClient.toString()).not.toMatch(
      /localStorage|sessionStorage|document\.cookie|location|history\.(push|replace)State/,
    );
  });

  it('renders HTML in the question and the answer as plain text', async () => {
    const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const t = setup(() => ndjson([{ type: 'delta', text: payload }, DONE]), '100');
    await t.submit('<b>太字</b>').result;
    expect(t.log.children.map((c) => c.textContent)).toEqual(['<b>太字</b>', payload]);
    expect(t.log.children.every((c) => c.tag === 'div' && c.children.length === 0)).toBe(true);
    expect(installChatClient.toString()).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write/,
    );
  });
});

const flatten = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(flatten)];
const texts = (el: FakeElement): string[] => flatten(el).map((e) => e.textContent ?? '');
const links = (el: FakeElement): FakeElement[] => flatten(el).filter((e) => e.tag === 'a');

describe('installChatClient: sources, failures and clearing', () => {
  const sources = [
    { title: '新曲発表', url: 'https://equal-love.jp/news/detail/1', date: '2025-01-02' },
    { title: '危険', url: 'javascript:alert(1)', date: '2025-01-03' },
    { title: 'http', url: 'http://equal-love.jp/news/detail/2', date: '2025-01-03' },
  ];

  it('shows safe source links, official links and the JST acquisition time with a caveat', async () => {
    const t = setup(() =>
      ndjson([
        { type: 'delta', text: '回答' },
        {
          type: 'done',
          sources,
          dataAsOf: { news: '2025-01-02T15:30:00.000Z', schedule: '2025-01-02T00:05:00Z' },
        },
      ]),
    );
    await t.submit('質問').result;
    expect(t.log.children.map((c) => c.dataset.role)).toEqual(['user', 'assistant', 'sources']);
    const footer = t.log.children[2]!;
    const anchors = links(footer);
    const external = anchors.filter((a) => a.target === '_blank');
    expect(external.every((a) => a.rel === 'noopener noreferrer')).toBe(true);
    expect(anchors.map((a) => a.href)).toEqual([
      'https://equal-love.jp/news/detail/1',
      SOURCE_URLS.news,
      SOURCE_URLS.schedule,
    ]);
    expect(anchors[0]!.textContent).toContain('新曲発表');
    const all = texts(footer).join('\n');
    expect(all).toContain('2025/01/03 00:30');
    expect(all).toContain('2025/01/02 09:05');
    expect(all).toContain('最新でない可能性');
    expect(all).not.toContain('javascript');
    expect(footer.children.every((c) => c.tag !== 'script')).toBe(true);
  });

  it('keeps the inlined official links in sync with SOURCE_URLS', () => {
    const src = installChatClient.toString();
    expect(src).toContain(SOURCE_URLS.news);
    expect(src).toContain(SOURCE_URLS.schedule);
  });

  it('discards the body on a guardrail intervention and shows a fixed refusal', async () => {
    const t = setup((n) =>
      n === 1
        ? ndjson([
            { type: 'delta', text: '不適切な本文' },
            { type: 'error', kind: 'blocked', message: 'サーバー文言' },
          ])
        : ndjson([DONE]),
    );
    await t.submit('質問').result;
    const answer = t.log.children[1]!;
    expect(answer.textContent).not.toContain('不適切な本文');
    expect(answer.textContent).not.toContain('サーバー文言');
    expect(answer.textContent).toContain('お答えできません');
    expect(t.log.children).toHaveLength(2);
    await t.submit('次').result;
    expect(t.body(1).history).toEqual([]);
  });

  it.each([
    ['timeout', '時間'],
    ['failed', '作成できません'],
  ])(
    'keeps the partial body on %s, appends the failure and excludes the turn',
    async (kind, fragment) => {
      const t = setup((n) =>
        n === 1
          ? ndjson([
              { type: 'delta', text: '途中まで' },
              { type: 'error', kind, message: 'サーバー文言' },
            ])
          : ndjson([DONE]),
      );
      await t.submit('質問').result;
      const text = t.log.children[1]!.textContent ?? '';
      expect(text.startsWith('途中まで')).toBe(true);
      expect(text).toContain(fragment);
      expect(text).not.toContain('サーバー文言');
      await t.submit('次').result;
      expect(t.body(1).history).toEqual([]);
    },
  );

  it('shows a login-required message on 401 and keeps the question', async () => {
    const t = setup(() => unauthorized());
    await t.submit('質問').result;
    expect(t.status.textContent).toContain('ログイン');
    expect(t.log.children).toHaveLength(0);
    expect(t.input.value).toBe('質問');
    expect(t.input.disabled).toBe(false);
  });

  it('clears the display and the held context on the clear button', async () => {
    const t = setup(() => ndjson([{ type: 'delta', text: '答' }, DONE]));
    await t.submit('一').result;
    expect(t.log.children.length).toBeGreaterThan(0);
    t.clear.listeners.click?.({ preventDefault: () => undefined });
    expect(t.log.children).toHaveLength(0);
    await t.submit('二').result;
    expect(t.body(1).history).toEqual([]);
  });
});

describe('CHAT_CLIENT_SCRIPT_SOURCE', () => {
  it('is self-contained: runs in a bare context with only injected globals', async () => {
    expect(() => new vm.Script(CHAT_CLIENT_SCRIPT_SOURCE)).not.toThrow();
    const els: Record<string, FakeElement> = {};
    for (const id of Object.values(CHAT_ELEMENT_IDS)) els[id] = new FakeElement();
    els[CHAT_ELEMENT_IDS.root]!.dataset.maxQuestionChars = '300';
    const fetchCalls: string[] = [];
    const context = vm.createContext({
      document: {
        getElementById: (id: string) => els[id] ?? null,
        createElement: (tag: string) => new FakeElement(tag),
      },
      fetch: async (url: string) => {
        fetchCalls.push(url);
        return ndjson([{ type: 'delta', text: '回答' }, DONE]);
      },
      crypto: webcrypto,
      window: {},
      TextEncoder,
      TextDecoder,
      Uint8Array,
      Array,
      Number,
      JSON,
      Math,
    });
    vm.runInContext(CHAT_CLIENT_SCRIPT_SOURCE, context);
    els[CHAT_ELEMENT_IDS.input]!.value = '質問';
    await els[CHAT_ELEMENT_IDS.form]!.listeners.submit?.({ preventDefault: () => undefined });
    expect(fetchCalls).toEqual([CHAT_MESSAGES_PATH]);
    expect(els[CHAT_ELEMENT_IDS.log]!.children.map((c) => c.textContent)).toEqual(['質問', '回答']);
  });

  it('also evaluates via new Function with no module scope', () => {
    const factory = new Function(`return (${installChatClient.toString()});`) as () => unknown;
    expect(typeof factory()).toBe('function');
  });
});
