import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  CLIENT_SCRIPT_SOURCE,
  installAuthClient,
  type ClientEnv,
} from '../../src/auth/client-script.js';

type Listener = (event: { preventDefault(): void }) => void;

class FakeElement {
  hidden = false;
  textContent = '';
  value = '';
  readonly listeners = new Map<string, Listener>();
  constructor(
    readonly dataset: Record<string, string | undefined> = {},
    readonly name = '',
    private readonly formOf?: () => FakeForm,
  ) {}
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, listener);
  }
  closest(selector: string) {
    return selector === 'form' ? (this.formOf?.() ?? null) : null;
  }
  async fire(type: string) {
    let prevented = false;
    this.listeners.get(type)?.({
      preventDefault() {
        prevented = true;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    return prevented;
  }
}

class FakeForm extends FakeElement {
  readonly inputs: FakeElement[] = [];
  readonly error = new FakeElement();
  readonly notice = new FakeElement();
  constructor(dataset: Record<string, string | undefined>, fields: Record<string, string> = {}) {
    super(dataset);
    this.error.hidden = true;
    this.notice.hidden = true;
    for (const [name, value] of Object.entries(fields)) {
      const input = new FakeElement({}, name);
      input.value = value;
      this.inputs.push(input);
    }
  }
  querySelectorAll(selector: string) {
    return selector === 'input[name]' ? this.inputs : [];
  }
  querySelector(selector: string) {
    if (selector === '[data-auth-error]') return this.error;
    if (selector === '[data-auth-notice]') return this.notice;
    const match = /^input\[name="(.+)"\]$/.exec(selector);
    return match ? (this.inputs.find((i) => i.name === match[1]) ?? null) : null;
  }
  field(name: string) {
    return this.inputs.find((i) => i.name === name);
  }
}

interface Fixture {
  forms: FakeForm[];
  logoutButtons?: FakeElement[];
  actionButtons?: FakeElement[];
  byId?: Record<string, FakeElement>;
}

function setup(fixture: Fixture, respond: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url, init);
  });
  const location = { href: '' };
  const document = {
    querySelectorAll(selector: string) {
      if (selector === 'form[data-auth-form]') return fixture.forms;
      if (selector === '[data-auth-logout]') return fixture.logoutButtons ?? [];
      if (selector === '[data-auth-action]') return fixture.actionButtons ?? [];
      return [];
    },
    getElementById: (id: string) => fixture.byId?.[id] ?? null,
  };
  const env = { document, fetch: fetchFn, crypto: webcrypto, location } as unknown as ClientEnv;
  installAuthClient(env);
  return { calls, location, fetchFn };
}

const okJson = (body: unknown) => Response.json(body, { status: 200 });
const errJson = (status: number, message: string) =>
  Response.json({ ok: false, error: { kind: 'x', message } }, { status });

describe('form submission', () => {
  it('posts JSON with the SHA-256 of the body and follows next on success', async () => {
    const form = new FakeForm(
      { endpoint: '/auth/login' },
      { email: 'fan@example.com', password: 'Abcdefgh12' },
    );
    const { calls, location } = setup({ forms: [form] }, () => okJson({ ok: true, next: '/' }));
    const prevented = await form.fire('submit');
    expect(prevented).toBe(true);
    const call = calls[0];
    expect(call?.url).toBe('/auth/login');
    expect(call?.init.method).toBe('POST');
    const body = call?.init.body as string;
    expect(JSON.parse(body)).toEqual({ email: 'fan@example.com', password: 'Abcdefgh12' });
    const headers = call?.init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-amz-content-sha256']).toBe(createHash('sha256').update(body).digest('hex'));
    expect(location.href).toBe('/');
  });

  it('shows the server message and does not navigate on failure', async () => {
    const form = new FakeForm({ endpoint: '/auth/login' }, { email: 'a@b.co', password: 'x' });
    const { location } = setup({ forms: [form] }, () => errJson(401, '正しくありません'));
    await form.fire('submit');
    expect(form.error.hidden).toBe(false);
    expect(form.error.textContent).toBe('正しくありません');
    expect(location.href).toBe('');
  });

  it('shows a generic message on a network failure', async () => {
    const form = new FakeForm({ endpoint: '/auth/login' }, { email: 'a@b.co', password: 'x' });
    const { fetchFn } = setup({ forms: [form] }, () => okJson({}));
    fetchFn.mockRejectedValueOnce(new TypeError('fetch failed'));
    await form.fire('submit');
    expect(form.error.hidden).toBe(false);
    expect(form.error.textContent).toContain('通信');
  });

  it('clears a previous error before sending again', async () => {
    const form = new FakeForm({ endpoint: '/auth/login' }, { email: 'a@b.co', password: 'x' });
    let fail = true;
    setup({ forms: [form] }, () => (fail ? errJson(401, 'bad') : okJson({ ok: true, next: '/' })));
    await form.fire('submit');
    expect(form.error.hidden).toBe(false);
    fail = false;
    await form.fire('submit');
    expect(form.error.hidden).toBe(true);
    expect(form.error.textContent).toBe('');
  });
});

describe('signup flow', () => {
  function signupFixture() {
    const signup = new FakeForm(
      { endpoint: '/auth/signup', hold: 'password', nextStep: 'confirm-form' },
      { email: 'fan@example.com', password: 'Abcdefgh12' },
    );
    const confirm = new FakeForm(
      { endpoint: '/auth/confirm', sendHeld: '' },
      { email: '', code: '' },
    );
    confirm.hidden = true;
    return {
      signup,
      confirm,
      fixture: { forms: [signup, confirm], byId: { 'confirm-form': confirm } },
    };
  }

  it('moves to the code step without navigating and keeps the password in memory only', async () => {
    const { signup, confirm, fixture } = signupFixture();
    const { calls, location } = setup(fixture, () => okJson({ ok: true }));
    await signup.fire('submit');
    expect(signup.hidden).toBe(true);
    expect(confirm.hidden).toBe(false);
    expect(confirm.field('email')?.value).toBe('fan@example.com');
    expect(location.href).toBe('');
    expect(calls).toHaveLength(1);
  });

  it('sends the held password with the code and follows next', async () => {
    const { signup, confirm, fixture } = signupFixture();
    const { calls, location } = setup(fixture, (url) =>
      url === '/auth/signup' ? okJson({ ok: true }) : okJson({ ok: true, next: '/' }),
    );
    await signup.fire('submit');
    const code = confirm.field('code');
    if (code) code.value = '000000';
    await confirm.fire('submit');
    const sent = JSON.parse(calls[1]?.init.body as string) as Record<string, string>;
    expect(sent).toEqual({ email: 'fan@example.com', code: '000000', password: 'Abcdefgh12' });
    expect(location.href).toBe('/');
  });

  it('keeps the held password after a wrong code so the user can retry', async () => {
    const { signup, confirm, fixture } = signupFixture();
    let confirmAttempts = 0;
    const { calls } = setup(fixture, (url) => {
      if (url === '/auth/signup') return okJson({ ok: true });
      confirmAttempts += 1;
      return confirmAttempts === 1
        ? errJson(400, 'コードが違います')
        : okJson({ ok: true, next: '/' });
    });
    await signup.fire('submit');
    await confirm.fire('submit');
    expect(confirm.error.textContent).toBe('コードが違います');
    await confirm.fire('submit');
    const second = JSON.parse(calls[2]?.init.body as string) as Record<string, string>;
    expect(second.password).toBe('Abcdefgh12');
  });

  it('does not send a password from a standalone confirm form', async () => {
    const standalone = new FakeForm({ endpoint: '/auth/confirm' }, { email: 'a@b.co', code: '1' });
    const { calls, location } = setup({ forms: [standalone] }, () =>
      okJson({ ok: true, next: '/login?confirmed=1' }),
    );
    await standalone.fire('submit');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ email: 'a@b.co', code: '1' });
    expect(location.href).toBe('/login?confirmed=1');
  });
});

describe('actions', () => {
  it('resends the code with the email field and shows a notice', async () => {
    const form = new FakeForm(
      { endpoint: '/auth/confirm' },
      { email: 'fan@example.com', code: '' },
    );
    const button = new FakeElement({ endpoint: '/auth/resend', fields: 'email' }, '', () => form);
    const { calls } = setup({ forms: [form], actionButtons: [button] }, () => okJson({ ok: true }));
    await button.fire('click');
    expect(calls[0]?.url).toBe('/auth/resend');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ email: 'fan@example.com' });
    expect(form.notice.hidden).toBe(false);
    expect(form.notice.textContent).toContain('再送');
  });

  it('shows an error when the resend fails', async () => {
    const form = new FakeForm({ endpoint: '/auth/confirm' }, { email: 'fan@example.com' });
    const button = new FakeElement({ endpoint: '/auth/resend', fields: 'email' }, '', () => form);
    setup({ forms: [form], actionButtons: [button] }, () => errJson(502, '送れませんでした'));
    await button.fire('click');
    expect(form.error.textContent).toBe('送れませんでした');
  });

  it('logs out with an empty JSON body and follows next', async () => {
    const button = new FakeElement();
    const { calls, location } = setup({ forms: [], logoutButtons: [button] }, () =>
      okJson({ ok: true, next: '/login' }),
    );
    await button.fire('click');
    expect(calls[0]?.url).toBe('/auth/logout');
    expect(calls[0]?.init.body).toBe('{}');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers['x-amz-content-sha256']).toBe(createHash('sha256').update('{}').digest('hex'));
    expect(location.href).toBe('/login');
  });
});

describe('CLIENT_SCRIPT_SOURCE', () => {
  it('runs standalone in a clean context using only browser globals', async () => {
    const form = new FakeForm({ endpoint: '/auth/login' }, { email: 'a@b.co', password: 'x' });
    const calls: string[] = [];
    const location = { href: '' };
    const fetchFn = async (url: string) => {
      calls.push(url);
      return okJson({ ok: true, next: '/' });
    };
    const window = {};
    vm.runInNewContext(CLIENT_SCRIPT_SOURCE, {
      window,
      document: {
        querySelectorAll: (s: string) => (s === 'form[data-auth-form]' ? [form] : []),
        getElementById: () => null,
      },
      fetch: fetchFn,
      crypto: webcrypto,
      location,
      TextEncoder,
    });
    await form.fire('submit');
    expect(calls).toEqual(['/auth/login']);
    expect(location.href).toBe('/');
  });

  it('does not contain secrets or server-only references', () => {
    expect(CLIENT_SCRIPT_SOURCE).not.toMatch(/process\.env|require\(|import /);
  });
});
