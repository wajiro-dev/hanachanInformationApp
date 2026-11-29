import { describe, expect, it } from 'vitest';
import { renderTopPage } from '../../src/views/top-page.js';

describe('renderTopPage', () => {
  it('keeps the unofficial notice for guests and shows no account bar', () => {
    const page = renderTopPage(undefined);
    expect(page).toContain('非公式');
    expect(page).not.toContain('data-auth-logout');
  });

  it('shows the signed-in email and a logout button wired to the auth script', () => {
    const page = renderTopPage({ id: 'u1', email: 'fan@example.com' });
    expect(page).toContain('fan@example.com');
    expect(page).toContain('data-auth-logout');
    expect(page).toContain('<script src="/auth/assets/client.js" defer></script>');
    expect(page).toContain('非公式');
  });

  it('escapes the email', () => {
    const page = renderTopPage({ id: 'u1', email: '<b>x</b>@example.com' });
    expect(page).not.toContain('<b>x</b>');
    expect(page).toContain('&lt;b&gt;x&lt;/b&gt;@example.com');
  });
});
