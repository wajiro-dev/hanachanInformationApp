export interface NotificationElement {
  hidden: boolean;
  disabled: boolean;
  textContent: string | null;
  readonly dataset: Record<string, string | undefined>;
  addEventListener(type: 'click', listener: () => unknown): void;
}

export interface NotificationClientEnv {
  readonly document: {
    querySelector(selector: string): NotificationElement | null;
    querySelectorAll(selector: string): ArrayLike<NotificationElement>;
  };
  readonly fetch: (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body: string;
      credentials: string;
    },
  ) => Promise<{ json(): Promise<unknown> }>;
  readonly crypto: {
    readonly subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
}

// This function is serialized into the browser script (see NOTIFICATION_CLIENT_SCRIPT_SOURCE), so it
// must stay self-contained: no imports, no references to module-level values.
export function installNotificationClient(env: NotificationClientEnv): void {
  const genericError = '保存できませんでした。時間をおいてもう一度お試しください。';
  const labels = {
    on: { status: '通知は ON です。', action: '通知を OFF にする' },
    off: { status: '通知は OFF です。', action: '通知を ON にする' },
  };

  const toHex = (buffer: ArrayBuffer): string =>
    Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const post = async (endpoint: string, data: Record<string, unknown>): Promise<boolean> => {
    try {
      const body = JSON.stringify(data);
      const digest = await env.crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const response = await env.fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-amz-content-sha256': toHex(digest) },
        body,
        credentials: 'same-origin',
      });
      const parsed = (await response.json()) as { ok?: unknown };
      return parsed.ok === true;
    } catch {
      return false;
    }
  };

  const error = env.document.querySelector('[data-notification-error]');
  const showError = (): void => {
    if (!error) return;
    error.textContent = genericError;
    error.hidden = false;
  };
  const clearError = (): void => {
    if (!error) return;
    error.textContent = '';
    error.hidden = true;
  };

  const status = env.document.querySelector('[data-notification-status]');
  for (const button of Array.from(env.document.querySelectorAll('[data-notification-toggle]'))) {
    button.addEventListener('click', () => {
      return (async () => {
        const endpoint = button.dataset.endpoint;
        if (endpoint === undefined) return;
        const nextEnabled = button.dataset.nextEnabled === 'true';
        const previousStatus = status ? status.textContent : null;
        const previousAction = button.textContent;
        clearError();
        button.disabled = true;
        const shown = nextEnabled ? labels.on : labels.off;
        if (status) status.textContent = shown.status;
        button.textContent = shown.action;
        const ok = await post(endpoint, { enabled: nextEnabled });
        if (ok) {
          button.dataset.nextEnabled = nextEnabled ? 'false' : 'true';
        } else {
          if (status) status.textContent = previousStatus;
          button.textContent = previousAction;
          showError();
        }
        button.disabled = false;
      })();
    });
  }

  for (const button of Array.from(env.document.querySelectorAll('[data-unsubscribe-confirm]'))) {
    button.addEventListener('click', () => {
      return (async () => {
        const endpoint = button.dataset.endpoint;
        const token = button.dataset.token;
        if (endpoint === undefined || token === undefined) return;
        clearError();
        button.disabled = true;
        const ok = await post(endpoint, { token });
        if (ok) {
          const pending = env.document.querySelector('[data-unsubscribe-pending]');
          const done = env.document.querySelector('[data-unsubscribe-done]');
          if (pending) pending.hidden = true;
          if (done) done.hidden = false;
        } else {
          button.disabled = false;
          showError();
        }
      })();
    });
  }
}

export const NOTIFICATION_CLIENT_SCRIPT_SOURCE = `(${installNotificationClient.toString()})({ document: document, fetch: fetch.bind(window), crypto: crypto });\n`;
