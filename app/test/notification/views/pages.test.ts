import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CLIENT_SCRIPT_SOURCE } from '../../../src/notification/client-script.js';
import {
  ACTION_TEXT,
  STATUS_TEXT,
  renderSettingsPage,
} from '../../../src/notification/views/settings-page.js';
import {
  renderUnsubscribeConfirmPage,
  renderUnsubscribeDonePage,
  renderUnsubscribeInvalidPage,
} from '../../../src/notification/views/unsubscribe-page.js';
import { subscriber } from '../store-contract.js';

const user = { id: 'u1', email: 'u1@example.com' };

describe('settings page', () => {
  it('shows the ON state with a switch-off action', () => {
    const html = renderSettingsPage({ user, subscriber: subscriber('u1'), welcome: false });
    expect(html).toContain(STATUS_TEXT.on);
    expect(html).toContain(ACTION_TEXT.on);
    expect(html).toContain('data-next-enabled="false"');
    expect(html).toContain('/notifications/client.js');
    expect(html).toContain('data-notification-error');
    expect(html).toContain('width=device-width');
    expect(html).toContain('JavaScript');
    expect(html).not.toContain('class="msg ok"');
    expect(html).not.toContain('<style');
    expect(html).toContain('<a href="/notifications" aria-current="page">通知</a>');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>通知設定</h1>');
    expect(html).toContain('<p class="status-line" data-notification-status>');
    expect(html).toContain('data-notification-toggle');
    expect(html).toMatch(/<p role="alert" class="msg err" data-notification-error hidden>/);
  });

  it('shows the OFF state with a switch-on action', () => {
    const html = renderSettingsPage({
      user,
      subscriber: subscriber('u1', { enabled: false }),
      welcome: false,
    });
    expect(html).toContain(STATUS_TEXT.off);
    expect(html).toContain(ACTION_TEXT.off);
    expect(html).toContain('data-next-enabled="true"');
  });

  it('explains the first registration and how to turn it OFF', () => {
    const html = renderSettingsPage({ user, subscriber: subscriber('u1'), welcome: true });
    expect(html).toContain('<p class="msg ok">通知を ON で登録しました');
    expect(html).toContain('OFF にできます');
  });

  it('escapes the email address and shows an error when settings are unavailable', () => {
    const html = renderSettingsPage({
      user,
      subscriber: subscriber('u1', { email: '"><script>x</script>@example.com' }),
      welcome: false,
    });
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('example.com');
    expect(
      renderSettingsPage({ user, subscriber: subscriber('u1'), welcome: false }),
    ).not.toContain('u1@example.com');
    const missing = renderSettingsPage({ user, subscriber: undefined, welcome: false });
    expect(missing).toContain('読み込めませんでした');
  });

  it('keeps the labels in sync with the client script', () => {
    for (const text of [...Object.values(STATUS_TEXT), ...Object.values(ACTION_TEXT)])
      expect(NOTIFICATION_CLIENT_SCRIPT_SOURCE).toContain(text);
  });
});

describe('unsubscribe pages', () => {
  it('renders a confirmation with noindex and an escaped token, without changing state', () => {
    const html = renderUnsubscribeConfirmPage('a.b"<x>');
    expect(html).toContain('noindex');
    expect(html).toContain('data-unsubscribe-confirm');
    expect(html).toContain('data-token="a.b&quot;&lt;x&gt;"');
    expect(html).toContain('data-unsubscribe-done');
    expect(html).toContain('JavaScript');
    expect(html).not.toContain('ログイン中');
    expect(html).not.toContain('<style');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h2>メール配信の停止</h2>');
    expect(html).toMatch(/<div data-unsubscribe-pending>[\s\S]*<div data-unsubscribe-done hidden>/);
    expect(html).toContain('<script src="/notifications/client.js" defer></script>');
  });

  it('renders the done page', () => {
    const html = renderUnsubscribeDonePage();
    expect(html).toContain('<h2>配信を停止しました</h2>');
    expect(html).toContain('<div data-unsubscribe-done>');
    expect(html).toContain('noindex');
  });

  it('renders the invalid-link page pointing to the settings screen', () => {
    const html = renderUnsubscribeInvalidPage();
    expect(html).toContain('<h2>リンクが無効です</h2>');
    expect(html).toContain('/notifications');
    expect(html).toContain('noindex');
    expect(html).not.toContain('data-unsubscribe-confirm');
  });
});
