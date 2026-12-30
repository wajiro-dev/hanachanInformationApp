import { describe, expect, it } from 'vitest';
import { renderConfirmPage } from '../../src/auth/views/confirm-page.js';
import { renderForgotPage } from '../../src/auth/views/forgot-page.js';
import { renderLoginPage } from '../../src/auth/views/login-page.js';
import { renderPrivacyPage } from '../../src/auth/views/privacy-page.js';
import { renderResetPage } from '../../src/auth/views/reset-page.js';
import { renderSignupPage } from '../../src/auth/views/signup-page.js';
import { renderChatPage } from '../../src/chatbot/views/chat-page.js';
import { renderNewsPage } from '../../src/feed/views/news-page.js';
import { renderSchedulePage } from '../../src/feed/views/schedule-page.js';
import { renderSettingsPage } from '../../src/notification/views/settings-page.js';
import {
  renderUnsubscribeConfirmPage,
  renderUnsubscribeDonePage,
  renderUnsubscribeInvalidPage,
} from '../../src/notification/views/unsubscribe-page.js';
import { APP_CSS_HREF } from '../../src/views/styles.js';
import { subscriber } from '../notification/store-contract.js';

const EMAIL = 'secret-fan@example.com';
const user = { id: 'u1', email: EMAIL };
const emptyView = { kind: 'no_data' } as const;

const guestScreens: Record<string, string> = {
  login: renderLoginPage({}),
  signup: renderSignupPage(),
  confirm: renderConfirmPage({ email: undefined }),
  forgot: renderForgotPage(),
  reset: renderResetPage({ email: undefined }),
  privacy: renderPrivacyPage(),
  unsubscribeConfirm: renderUnsubscribeConfirmPage('tok'),
  unsubscribeDone: renderUnsubscribeDonePage(),
  unsubscribeInvalid: renderUnsubscribeInvalidPage(),
};

const appScreens: Record<string, string> = {
  news: renderNewsPage({ user, view: emptyView }),
  schedule: renderSchedulePage({ user, view: emptyView }),
  chat: renderChatPage({ user, enabled: true, maxQuestionChars: 300 }),
  notifications: renderSettingsPage({ user, subscriber: subscriber('u1'), welcome: false }),
};

const all = { ...guestScreens, ...appScreens };

describe.each(Object.entries(all))('%s', (_name, html) => {
  it('uses only the shared stylesheet', () => {
    expect(html).not.toContain('<style');
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).toContain(`href="${APP_CSS_HREF}"`);
  });

  it('shows the unofficial notice and one h1, and never the email', () => {
    expect(html).toContain('非公式');
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).not.toContain(EMAIL);
  });
});

describe('app screens', () => {
  it.each(Object.entries(appScreens))('%s has 4 tabs and exactly one current', (_n, html) => {
    const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    expect(nav.match(/<a /g)).toHaveLength(4);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('data-auth-logout');
  });
});

describe('guest screens', () => {
  it.each(Object.entries(guestScreens))('%s has no app header', (_n, html) => {
    expect(html).not.toContain('<header');
    expect(html).not.toContain('<nav');
    expect(html).not.toContain('data-auth-logout');
  });
});
