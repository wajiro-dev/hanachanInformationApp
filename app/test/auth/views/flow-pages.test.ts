import { describe, expect, it } from 'vitest';
import { PASSWORD_RULES_TEXT } from '../../../src/auth/password-policy.js';
import { renderConfirmPage } from '../../../src/auth/views/confirm-page.js';
import { renderForgotPage } from '../../../src/auth/views/forgot-page.js';
import { renderResetPage } from '../../../src/auth/views/reset-page.js';
import { renderSignupPage } from '../../../src/auth/views/signup-page.js';

describe('renderSignupPage', () => {
  const page = renderSignupPage();

  it('has a credentials step that holds the password and moves to the code step', () => {
    expect(page).toMatch(/<form[^>]*data-auth-form[^>]*data-endpoint="\/auth\/signup"/);
    expect(page).toContain('data-hold="password"');
    expect(page).toContain('data-next-step="confirm-form"');
    expect(page).toContain('name="email"');
    expect(page).toContain('name="password"');
    expect(page).toContain('autocomplete="new-password"');
  });

  it('shows the password rules', () => {
    expect(page).toContain(PASSWORD_RULES_TEXT);
  });

  it('has a hidden code step that sends the held password with the code', () => {
    expect(page).toMatch(/<form[^>]*id="confirm-form"[^>]*hidden/);
    expect(page).toMatch(
      /<form[^>]*data-endpoint="\/auth\/confirm"[^>]*data-send-held|<form[^>]*data-send-held[^>]*data-endpoint="\/auth\/confirm"/,
    );
    expect(page).toContain('name="code"');
    expect(page).toContain('autocomplete="one-time-code"');
  });

  it('offers resending the code and explains what to do if it does not arrive', () => {
    expect(page).toMatch(/<button[^>]*data-auth-action[^>]*data-endpoint="\/auth\/resend"/);
    expect(page).toContain('登録済み');
    expect(page).toContain('href="/login"');
  });

  it('links to the login page and the privacy policy', () => {
    expect(page).toContain('href="/login"');
    expect(page).toContain('href="/privacy"');
  });
});

describe('renderConfirmPage', () => {
  it('shows the email from the query escaped, and a code input', () => {
    const page = renderConfirmPage({ email: 'a"b@example.com' });
    expect(page).toContain('value="a&quot;b@example.com"');
    expect(page).not.toContain('value="a"b@example.com"');
    expect(page).toMatch(/<form[^>]*data-auth-form[^>]*data-endpoint="\/auth\/confirm"/);
    expect(page).not.toContain('data-send-held');
    expect(page).toContain('name="code"');
  });

  it('offers resending the code', () => {
    const page = renderConfirmPage({ email: 'fan@example.com' });
    expect(page).toMatch(/<button[^>]*data-auth-action[^>]*data-endpoint="\/auth\/resend"/);
  });

  it('works without an email', () => {
    expect(renderConfirmPage({ email: undefined })).toContain('name="email"');
  });
});

describe('renderForgotPage', () => {
  const page = renderForgotPage();

  it('has an email form that posts to the forgot endpoint', () => {
    expect(page).toMatch(/<form[^>]*data-auth-form[^>]*data-endpoint="\/auth\/forgot"/);
    expect(page).toContain('name="email"');
    expect(page).toContain('href="/login"');
  });
});

describe('renderResetPage', () => {
  const page = renderResetPage({ email: 'fan@example.com' });

  it('has email, code and new password inputs posting to the reset endpoint', () => {
    expect(page).toMatch(/<form[^>]*data-auth-form[^>]*data-endpoint="\/auth\/reset"/);
    expect(page).toContain('value="fan@example.com"');
    expect(page).toContain('name="code"');
    expect(page).toContain('name="newPassword"');
    expect(page).toContain('autocomplete="new-password"');
  });

  it('shows the rules and a way to request a new code', () => {
    expect(page).toContain(PASSWORD_RULES_TEXT);
    expect(page).toContain('href="/forgot-password"');
  });

  it('escapes the email', () => {
    expect(renderResetPage({ email: '<x>' })).toContain('value="&lt;x&gt;"');
  });
});
