import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createSameOriginGuard } from '../../src/auth/same-origin.js';

function app() {
  const a = new Hono();
  a.use(
    '*',
    createSameOriginGuard(async () => 'https://site.example'),
  );
  a.post('/x', (c) => c.json({ ok: true }));
  return a;
}

const json = 'application/json';

describe('createSameOriginGuard', () => {
  it('allows a JSON request from the allowed origin', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: { origin: 'https://site.example', 'content-type': json },
      body: '{}',
    });
    expect(res.status).toBe(200);
  });

  it('allows a content type with a charset', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: {
        origin: 'https://site.example',
        'content-type': 'application/json; charset=utf-8',
      },
      body: '{}',
    });
    expect(res.status).toBe(200);
  });

  it('rejects a different origin', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': json },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('rejects a missing origin', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: { 'content-type': json },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('rejects form encoded bodies', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: {
        origin: 'https://site.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'a=b',
    });
    expect(res.status).toBe(403);
  });

  it('rejects a missing content type', async () => {
    const res = await app().request('/x', {
      method: 'POST',
      headers: { origin: 'https://site.example' },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('returns a JSON error body', async () => {
    const res = await app().request('/x', { method: 'POST', body: '{}' });
    const body = (await res.json()) as { ok: boolean; error: { kind: string } };
    expect(body.ok).toBe(false);
    expect(body.error.kind).toBe('forbidden');
  });
});
