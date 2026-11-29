export interface ClientElement {
  hidden: boolean;
  textContent: string | null;
  readonly dataset: Readonly<Record<string, string | undefined>>;
  addEventListener(
    type: 'submit' | 'click',
    listener: (event: { preventDefault(): void }) => unknown,
  ): void;
}

export interface ClientInput {
  readonly name: string;
  value: string;
}

export interface ClientForm extends ClientElement {
  querySelectorAll(selector: string): ArrayLike<ClientInput>;
  querySelector(selector: string): (ClientElement & ClientInput) | null;
}

export interface ClientButton extends ClientElement {
  closest(selector: string): ClientForm | null;
}

export interface ClientEnv {
  readonly document: {
    querySelectorAll(selector: string): ArrayLike<ClientForm & ClientButton>;
    getElementById(id: string): ClientForm | null;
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
  readonly location: { href: string };
}

// This function is serialized into the browser script (see CLIENT_SCRIPT_SOURCE), so it must stay
// self-contained: no imports, no references to module-level values.
export function installAuthClient(env: ClientEnv): void {
  const held: { password: string | undefined } = { password: undefined };
  const genericError = '通信に失敗しました。時間をおいてもう一度お試しください。';

  const toHex = (buffer: ArrayBuffer): string =>
    Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const post = async (
    endpoint: string,
    data: Record<string, string>,
  ): Promise<{ ok: boolean; next: string | undefined; message: string }> => {
    try {
      const body = JSON.stringify(data);
      const digest = await env.crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const response = await env.fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-amz-content-sha256': toHex(digest) },
        body,
        credentials: 'same-origin',
      });
      let parsed: { ok?: unknown; next?: unknown; error?: { message?: unknown } } = {};
      try {
        parsed = (await response.json()) as typeof parsed;
      } catch {
        parsed = {};
      }
      const message = parsed.error?.message;
      return {
        ok: parsed.ok === true,
        next: typeof parsed.next === 'string' ? parsed.next : undefined,
        message: typeof message === 'string' && message !== '' ? message : genericError,
      };
    } catch {
      return { ok: false, next: undefined, message: genericError };
    }
  };

  const collect = (form: ClientForm): Record<string, string> => {
    const fields: Record<string, string> = {};
    for (const input of Array.from(form.querySelectorAll('input[name]'))) {
      fields[input.name] = input.value;
    }
    return fields;
  };

  const clearMessages = (form: ClientForm): void => {
    const error = form.querySelector('[data-auth-error]');
    if (error) {
      error.textContent = '';
      error.hidden = true;
    }
    const notice = form.querySelector('[data-auth-notice]');
    if (notice) notice.hidden = true;
  };

  const showError = (form: ClientForm, message: string): void => {
    const error = form.querySelector('[data-auth-error]');
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  };

  for (const form of Array.from(env.document.querySelectorAll('form[data-auth-form]'))) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      return (async () => {
        clearMessages(form);
        const endpoint = form.dataset.endpoint;
        if (endpoint === undefined) return;
        const fields = collect(form);
        if (form.dataset.sendHeld !== undefined && held.password !== undefined) {
          fields.password = held.password;
        }
        const result = await post(endpoint, fields);
        if (!result.ok) {
          showError(form, result.message);
          return;
        }
        if (form.dataset.hold === 'password') {
          held.password = fields.password;
          const stepId = form.dataset.nextStep;
          const next = stepId === undefined ? null : env.document.getElementById(stepId);
          if (next) {
            const email = next.querySelector('input[name="email"]');
            if (email) email.value = fields.email ?? '';
            form.hidden = true;
            next.hidden = false;
            return;
          }
        }
        held.password = undefined;
        if (result.next !== undefined) env.location.href = result.next;
      })();
    });
  }

  for (const button of Array.from(env.document.querySelectorAll('[data-auth-action]'))) {
    button.addEventListener('click', () => {
      return (async () => {
        const form = button.closest('form');
        const endpoint = button.dataset.endpoint;
        if (!form || endpoint === undefined) return;
        clearMessages(form);
        const all = collect(form);
        const data: Record<string, string> = {};
        for (const name of (button.dataset.fields ?? '').split(',')) {
          if (name !== '') data[name] = all[name] ?? '';
        }
        const result = await post(endpoint, data);
        if (!result.ok) {
          showError(form, result.message);
          return;
        }
        const notice = form.querySelector('[data-auth-notice]');
        if (notice) {
          notice.textContent = '確認コードを再送しました。メールをご確認ください。';
          notice.hidden = false;
        }
      })();
    });
  }

  for (const button of Array.from(env.document.querySelectorAll('[data-auth-logout]'))) {
    button.addEventListener('click', () => {
      return (async () => {
        const result = await post('/auth/logout', {});
        if (result.ok && result.next !== undefined) env.location.href = result.next;
      })();
    });
  }
}

export const CLIENT_SCRIPT_SOURCE = `(${installAuthClient.toString()})({ document: document, fetch: fetch.bind(window), crypto: crypto, location: location });\n`;
