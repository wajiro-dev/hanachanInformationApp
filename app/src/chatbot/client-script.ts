export interface ChatClientElement {
  textContent: string | null;
  disabled: boolean;
  value: string;
  readonly dataset: Record<string, string | undefined>;
  appendChild(child: ChatClientElement): unknown;
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => unknown): void;
  focus?(): void;
  href?: string;
  target?: string;
  rel?: string;
}

export interface ChatClientResponse {
  readonly status?: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  readonly body: {
    getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> };
  } | null;
}

export interface ChatClientEnv {
  readonly document: {
    getElementById(id: string): ChatClientElement | null;
    createElement(tag: string): ChatClientElement;
  };
  readonly fetch: (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body: string;
      credentials: string;
    },
  ) => Promise<ChatClientResponse>;
  readonly crypto: {
    readonly subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
}

// This function is serialized into the browser script (see CHAT_CLIENT_SCRIPT_SOURCE), so it
// must stay self-contained: no imports, no references to module-level values. The constants below
// mirror app/src/chatbot/types.ts and chat-page.ts (a test keeps them in sync).
export function installChatClient(env: ChatClientEnv): void {
  const ids = {
    root: 'chat-root',
    log: 'chat-log',
    form: 'chat-form',
    input: 'chat-input',
    send: 'chat-send',
    status: 'chat-status',
    clear: 'chat-clear',
  };
  // Official list pages (mirrors SOURCE_URLS in app/src/feed/policy.ts; a test keeps them in sync).
  const officialLinks = [
    { label: '公式 NEWS', url: 'https://equal-love.jp/news' },
    { label: '公式 SCHEDULE', url: 'https://equal-love.jp/schedule' },
  ];
  const messagesPath = '/chat/messages';
  const maxHistoryTurns = 6;
  const maxHistoryMessageChars = 1500;
  const defaultMaxQuestionChars = 300;
  const messages = {
    empty: '質問を入力してください。',
    tooLong: (max: number): string => `質問は${max}文字以内で入力してください。`,
    generating: '回答を作成しています…',
    networkFailure: '通信に失敗しました。時間をおいてもう一度お試しください。',
    loginRequired: 'ログインが必要です。ログインしてからもう一度お試しください。',
    blocked: 'この内容にはお答えできません。別の質問をお試しください。',
    timeout: '回答の作成に時間がかかりすぎたため、途中で中断しました。',
    failed: '回答を作成できませんでした。時間をおいてもう一度お試しください。',
    sources: '出典',
    detailGuide: '詳細は公式サイトでご確認ください。',
    asOf: (label: string, time: string): string => `${label}の情報の取得日時(日本時間): ${time}`,
    news: 'NEWS',
    schedule: 'SCHEDULE',
    stale: '最新でない可能性があります。最新の情報は公式サイトで確認してください。',
    rejection: {
      invalid_input: '質問を入力してください。入力内容を確認してもう一度お試しください。',
      too_long: '質問が長すぎます。短くしてもう一度お試しください。',
      forbidden: 'リクエストを受け付けられませんでした。ページを再読み込みしてください。',
      user_limited: '利用回数の上限に達しました。時間をおいてもう一度お試しください。',
      global_limited: '現在アクセスが集中しています。時間をおいてもう一度お試しください。',
      disabled: '現在利用できません。しばらくしてからお試しください。',
      unavailable: '現在回答できません。時間をおいてもう一度お試しください。',
    } as Record<string, string>,
  };

  const root = env.document.getElementById(ids.root);
  const log = env.document.getElementById(ids.log);
  const form = env.document.getElementById(ids.form);
  const input = env.document.getElementById(ids.input);
  const send = env.document.getElementById(ids.send);
  const status = env.document.getElementById(ids.status);
  const clear = env.document.getElementById(ids.clear);
  if (!root || !log || !form || !input || !send || !status) return;

  const parsedMax = Number(root.dataset.maxQuestionChars);
  const maxQuestionChars =
    Number.isFinite(parsedMax) && parsedMax >= 1 ? Math.trunc(parsedMax) : defaultMaxQuestionChars;

  // The conversation context lives only in this variable (never in Web Storage, cookies or the URL).
  // Entries alternate user / assistant and are appended in pairs once a turn has completed.
  let history: { role: 'user' | 'assistant'; text: string }[] = [];
  let busy = false;

  const charCount = (text: string): number => Array.from(text).length;
  const truncateChars = (text: string, max: number): string =>
    charCount(text) > max ? Array.from(text).slice(0, max).join('') : text;
  // Answer ids such as [N1] / [S12] are internal; hide them, including a half-received one at the end.
  const stripIds = (text: string): string =>
    text.replace(/\[[NS]\d+\]/g, '').replace(/\[(?:[NS]\d*)?$/, '');

  const toHex = (buffer: ArrayBuffer): string =>
    Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const setBusy = (value: boolean): void => {
    busy = value;
    input.disabled = value;
    send.disabled = value;
  };
  const showStatus = (text: string): void => {
    status.textContent = text;
  };
  const addBlock = (role: 'user' | 'assistant', text: string): ChatClientElement => {
    const block = env.document.createElement('div');
    block.dataset.role = role;
    block.textContent = text;
    log.appendChild(block);
    return block;
  };

  // Only absolute https URLs without credentials are ever put into an href.
  const isSafeUrl = (url: unknown): url is string =>
    typeof url === 'string' && /^https:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i.test(url);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const formatJst = (iso: unknown): string => {
    if (typeof iso !== 'string') return '';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms + 9 * 60 * 60 * 1000);
    return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  };
  const addText = (parent: ChatClientElement, text: string): void => {
    const el = env.document.createElement('p');
    el.textContent = text;
    parent.appendChild(el);
  };
  const addLink = (parent: ChatClientElement, text: string, url: string): void => {
    const a = env.document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    const item = env.document.createElement('li');
    item.appendChild(a);
    parent.appendChild(item);
  };
  const renderFooter = (event: Record<string, unknown>): void => {
    const sources = (Array.isArray(event.sources) ? event.sources : []).filter(
      (s: { url?: unknown; title?: unknown }) =>
        s !== null && typeof s === 'object' && isSafeUrl(s.url),
    ) as { title?: unknown; url: string; date?: unknown }[];
    const asOf = (
      event.dataAsOf !== null && typeof event.dataAsOf === 'object' ? event.dataAsOf : {}
    ) as { news?: unknown; schedule?: unknown };
    const times = [
      { label: messages.news, time: formatJst(asOf.news) },
      { label: messages.schedule, time: formatJst(asOf.schedule) },
    ].filter((t) => t.time !== '');
    if (sources.length === 0 && times.length === 0) return;

    const footer = env.document.createElement('div');
    footer.dataset.role = 'sources';
    if (sources.length > 0) {
      addText(footer, messages.sources);
      const list = env.document.createElement('ul');
      for (const source of sources) {
        const title =
          typeof source.title === 'string' && source.title !== '' ? source.title : source.url;
        const date =
          typeof source.date === 'string' && source.date !== '' ? `(${source.date})` : '';
        addLink(list, `${title}${date}`, source.url);
      }
      footer.appendChild(list);
    }
    addText(footer, messages.detailGuide);
    const official = env.document.createElement('ul');
    for (const link of officialLinks) addLink(official, link.label, link.url);
    footer.appendChild(official);
    for (const t of times) addText(footer, messages.asOf(t.label, t.time));
    addText(footer, messages.stale);
    log.appendChild(footer);
  };

  const showRejection = (body: unknown): void => {
    const error = (body as { error?: { kind?: unknown; message?: unknown } } | null)?.error;
    const kind = typeof error?.kind === 'string' ? error.kind : '';
    const fixed = messages.rejection[kind];
    const message =
      fixed !== undefined
        ? fixed
        : typeof error?.message === 'string' && error.message !== ''
          ? error.message
          : messages.networkFailure;
    showStatus(message);
  };

  // Reads NDJSON (one ChatStreamEvent per line) and calls onEvent for each parsed line.
  const readEvents = async (
    response: ChatClientResponse,
    onEvent: (event: Record<string, unknown>) => void,
  ): Promise<void> => {
    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    const flushLine = (line: string): void => {
      if (line.trim() === '') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (parsed !== null && typeof parsed === 'object') {
        onEvent(parsed as Record<string, unknown>);
      }
    };
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffered += decoder.decode(chunk.value, { stream: true });
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        flushLine(buffered.slice(0, newline));
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf('\n');
      }
    }
    buffered += decoder.decode();
    flushLine(buffered);
  };

  const recentHistory = (): { role: 'user' | 'assistant'; text: string }[] =>
    history
      .slice(-maxHistoryTurns * 2)
      .map((m) => ({ role: m.role, text: truncateChars(m.text, maxHistoryMessageChars) }));

  const submit = async (): Promise<void> => {
    if (busy) return;
    const question = input.value.trim();
    if (question === '') {
      showStatus(messages.empty);
      return;
    }
    if (charCount(question) > maxQuestionChars) {
      showStatus(messages.tooLong(maxQuestionChars));
      return;
    }

    setBusy(true);
    showStatus(messages.generating);
    try {
      const body = JSON.stringify({ question, history: recentHistory() });
      const digest = await env.crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const response = await env.fetch(messagesPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-amz-content-sha256': toHex(digest) },
        body,
        credentials: 'same-origin',
      });
      if (response.status === 401) {
        showStatus(messages.loginRequired);
        setBusy(false);
        return;
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

      if (contentType.includes('application/x-ndjson')) {
        addBlock('user', question);
        input.value = '';
        const answer = addBlock('assistant', '');
        let received = '';
        let completed = false;
        let failure = '';
        await readEvents(response, (event) => {
          if (event.type === 'delta' && typeof event.text === 'string') {
            received += event.text;
            answer.textContent = stripIds(received);
          } else if (event.type === 'done') {
            if (failure === '') {
              completed = true;
              renderFooter(event);
            }
          } else if (event.type === 'error' && failure === '') {
            failure = typeof event.kind === 'string' ? event.kind : 'failed';
            if (failure === 'blocked') {
              // A guardrail intervention discards the whole body received so far.
              received = '';
              answer.textContent = messages.blocked;
            } else {
              const note = failure === 'timeout' ? messages.timeout : messages.failed;
              const body = stripIds(received);
              answer.textContent = body === '' ? note : `${body}\n\n${note}`;
            }
          }
        });
        showStatus('');
        const finalText = stripIds(received);
        if (completed && failure === '' && finalText.trim() !== '') {
          history = history.concat([
            { role: 'user', text: question },
            { role: 'assistant', text: finalText },
          ]);
        }
      } else if (contentType.includes('application/json')) {
        showRejection(await response.json());
      } else {
        showStatus(messages.networkFailure);
      }
    } catch {
      showStatus(messages.networkFailure);
    }
    setBusy(false);
  };

  if (clear) {
    clear.addEventListener('click', () => {
      if (busy) return;
      log.textContent = '';
      history = [];
      showStatus('');
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    return submit();
  });
}

export const CHAT_CLIENT_SCRIPT_SOURCE = `(${installChatClient.toString()})({ document: document, fetch: fetch.bind(window), crypto: crypto });\n`;
