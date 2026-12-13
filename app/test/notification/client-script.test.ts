import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_CLIENT_SCRIPT_SOURCE,
  installNotificationClient,
  type NotificationClientEnv,
  type NotificationElement,
} from '../../src/notification/client-script.js';

class FakeElement implements NotificationElement {
  hidden = false;
  disabled = false;
  listener: (() => unknown) | undefined;
  constructor(
    public textContent: string | null = '',
    readonly dataset: Record<string, string | undefined> = {},
  ) {}
  addEventListener(_type: 'click', listener: () => unknown) {
    this.listener = listener;
  }
  click() {
    return this.listener?.();
  }
}

function setup(respond: () => Promise<{ json(): Promise<unknown> }>) {
  const status = new FakeElement('通知は ON です。');
  const error = new FakeElement('');
  error.hidden = true;
  const toggle = new FakeElement('通知を OFF にする', {
    endpoint: '/notifications/settings',
    nextEnabled: 'false',
  });
  const confirm = new FakeElement('配信を停止する', { endpoint: '/unsubscribe', token: 'a.b' });
  const pending = new FakeElement('');
  const done = new FakeElement('');
  done.hidden = true;
  const calls: { url: string; init: Parameters<NotificationClientEnv['fetch']>[1] }[] = [];
  const bySelector: Record<string, FakeElement[]> = {
    '[data-notification-status]': [status],
    '[data-notification-error]': [error],
    '[data-notification-toggle]': [toggle],
    '[data-unsubscribe-confirm]': [confirm],
    '[data-unsubscribe-pending]': [pending],
    '[data-unsubscribe-done]': [done],
  };
  installNotificationClient({
    document: {
      querySelector: (selector) => bySelector[selector]?.[0] ?? null,
      querySelectorAll: (selector) => bySelector[selector] ?? [],
    },
    fetch: vi.fn(async (url, init) => {
      calls.push({ url, init });
      return respond();
    }),
    crypto: webcrypto as unknown as NotificationClientEnv['crypto'],
  });
  return { status, error, toggle, confirm, pending, done, calls };
}

const ok = () => Promise.resolve({ json: () => Promise.resolve({ ok: true }) });
const fail = () => Promise.resolve({ json: () => Promise.resolve({ error: 'x' }) });

describe('notification client script', () => {
  it('posts JSON with the body SHA-256 header and updates the display on success', async () => {
    const ctx = setup(ok);
    await ctx.toggle.click();
    const call = ctx.calls[0]!;
    expect(call.url).toBe('/notifications/settings');
    expect(call.init.method).toBe('POST');
    expect(call.init.body).toBe('{"enabled":false}');
    expect(call.init.headers['content-type']).toBe('application/json');
    expect(call.init.headers['x-amz-content-sha256']).toBe(
      createHash('sha256').update(call.init.body).digest('hex'),
    );
    expect(ctx.status.textContent).toBe('通知は OFF です。');
    expect(ctx.toggle.textContent).toBe('通知を ON にする');
    expect(ctx.toggle.dataset.nextEnabled).toBe('true');
    expect(ctx.toggle.disabled).toBe(false);
    expect(ctx.error.hidden).toBe(true);
  });

  it('disables the button while sending', async () => {
    let release: (() => void) | undefined;
    const ctx = setup(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ json: () => Promise.resolve({ ok: true }) });
        }),
    );
    const pending = ctx.toggle.click();
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(ctx.toggle.disabled).toBe(true);
    release?.();
    await pending;
    expect(ctx.toggle.disabled).toBe(false);
  });

  it('restores the display and shows an error when saving fails', async () => {
    const ctx = setup(fail);
    await ctx.toggle.click();
    expect(ctx.status.textContent).toBe('通知は ON です。');
    expect(ctx.toggle.textContent).toBe('通知を OFF にする');
    expect(ctx.toggle.dataset.nextEnabled).toBe('false');
    expect(ctx.error.hidden).toBe(false);
    expect(ctx.error.textContent).not.toBe('');
    expect(ctx.toggle.disabled).toBe(false);
  });

  it('restores the display when the request itself fails', async () => {
    const ctx = setup(() => Promise.reject(new Error('offline')));
    await ctx.toggle.click();
    expect(ctx.status.textContent).toBe('通知は ON です。');
    expect(ctx.error.hidden).toBe(false);
  });

  it('confirms an unsubscribe with the token', async () => {
    const ctx = setup(ok);
    await ctx.confirm.click();
    expect(ctx.calls[0]!.url).toBe('/unsubscribe');
    expect(ctx.calls[0]!.init.body).toBe('{"token":"a.b"}');
    expect(ctx.pending.hidden).toBe(true);
    expect(ctx.done.hidden).toBe(false);
  });

  it('keeps the confirmation visible and shows an error when unsubscribing fails', async () => {
    const ctx = setup(fail);
    await ctx.confirm.click();
    expect(ctx.pending.hidden).toBe(false);
    expect(ctx.done.hidden).toBe(true);
    expect(ctx.error.hidden).toBe(false);
    expect(ctx.confirm.disabled).toBe(false);
  });

  it('serializes into a self-contained browser script', () => {
    expect(NOTIFICATION_CLIENT_SCRIPT_SOURCE).toContain('x-amz-content-sha256');
    expect(() => new vm.Script(NOTIFICATION_CLIENT_SCRIPT_SOURCE)).not.toThrow();
    const context = vm.createContext({
      document: { querySelector: () => null, querySelectorAll: () => [] },
      fetch: () => Promise.reject(new Error('unused')),
      crypto: webcrypto,
      window: {},
    });
    expect(() => vm.runInContext(NOTIFICATION_CLIENT_SCRIPT_SOURCE, context)).not.toThrow();
  });
});
