export interface ChatClientElement {
  textContent: string | null;
  disabled: boolean;
  value: string;
  readonly dataset: Record<string, string | undefined>;
  appendChild(child: ChatClientElement): unknown;
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => unknown): void;
  focus?(): void;
}

export interface ChatClientResponse {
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
  };
  const messagesPath = '/chat/messages';
  const maxHistoryTurns = 6;
  const maxHistoryMessageChars = 1500;
  const defaultMaxQuestionChars = 300;
  const messages = {
    empty: '質問を入力してください。',
    tooLong: (max: number): string => `質問は${max}文字以内で入力してください。`,
    generating: '回答を作成しています…',
    networkFailure: '通信に失敗しました。時間をおいてもう一度お試しください。',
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
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

      if (contentType.includes('application/x-ndjson')) {
        addBlock('user', question);
        input.value = '';
        const answer = addBlock('assistant', '');
        let received = '';
        let completed = false;
        await readEvents(response, (event) => {
          if (event.type === 'delta' && typeof event.text === 'string') {
            received += event.text;
            answer.textContent = stripIds(received);
          } else if (event.type === 'done') {
            completed = true;
          }
        });
        showStatus('');
        const finalText = stripIds(received);
        if (completed && finalText.trim() !== '') {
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

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    return submit();
  });
}

export const CHAT_CLIENT_SCRIPT_SOURCE = `(${installChatClient.toString()})({ document: document, fetch: fetch.bind(window), crypto: crypto });\n`;
