import { describe, expect, it } from 'vitest';
import { redirectFunctionCode } from '../lib/redirect-function.js';

type Query = Record<string, { value: string; multiValue?: { value: string }[] }>;
interface Req {
  method: string;
  uri: string;
  querystring: Query;
  headers: Record<string, { value: string }>;
}
interface Redirect {
  statusCode: number;
  headers: Record<string, { value: string }>;
}

const HOST = 'app.hanachan-info.com';
const handler = new Function(`${redirectFunctionCode(HOST)}; return handler;`)() as (e: {
  request: Req;
}) => Req | Redirect;

const request = (overrides: Partial<Req> = {}): Req => ({
  method: 'GET',
  uri: '/news',
  querystring: {},
  headers: { host: { value: 'd111111abcdef8.cloudfront.net' } },
  ...overrides,
});

const redirect = (req: Req): Redirect => handler({ request: req }) as Redirect;

describe('redirect function', () => {
  it('lets the new host through untouched, case-insensitively', () => {
    const req = request({ headers: { host: { value: 'App.Hanachan-Info.com' } } });
    expect(handler({ request: req })).toBe(req);
  });

  it('redirects GET and HEAD permanently, keeping path and query', () => {
    for (const method of ['GET', 'HEAD']) {
      const res = redirect(request({ method, uri: '/schedule' }));
      expect(res.statusCode).toBe(301);
      expect(res.headers.location?.value).toBe(`https://${HOST}/schedule`);
    }
  });

  it('uses a method-preserving redirect for other methods', () => {
    for (const method of ['POST', 'PUT', 'DELETE'])
      expect(redirect(request({ method, uri: '/unsubscribe' })).statusCode).toBe(308);
  });

  it('keeps the unsubscribe token and other parameters', () => {
    const res = redirect(
      request({
        uri: '/unsubscribe',
        querystring: { token: { value: 'dTEtMQ.c2ln-_x' }, welcome: { value: '1' } },
      }),
    );
    expect(res.headers.location?.value).toBe(
      `https://${HOST}/unsubscribe?token=dTEtMQ.c2ln-_x&welcome=1`,
    );
  });

  it('keeps repeated and empty parameters', () => {
    const res = redirect(
      request({
        querystring: {
          tag: { value: 'a', multiValue: [{ value: 'a' }, { value: 'b' }] },
          flag: { value: '' },
        },
      }),
    );
    expect(res.headers.location?.value).toBe(`https://${HOST}/news?tag=a&tag=b&flag`);
  });

  it('does not double-encode, but neutralizes unsafe characters', () => {
    const res = redirect(request({ uri: '/a%20b', querystring: { q: { value: 'x%2By\r\nz#w' } } }));
    expect(res.headers.location?.value).toBe(`https://${HOST}/a%20b?q=x%2By%0D%0Az%23w`);
  });

  it('redirects when the host header is missing and never caches the redirect', () => {
    const res = redirect(request({ headers: {} }));
    expect(res.statusCode).toBe(301);
    expect(res.headers['cache-control']?.value).toBe('no-store');
  });

  it('targets only the embedded host, never one taken from the request', () => {
    const res = redirect(request({ headers: { host: { value: 'evil.example.com' } } }));
    expect(res.headers.location?.value.startsWith(`https://${HOST}/`)).toBe(true);
  });

  it('embeds hostile host names as data, not code', () => {
    const code = redirectFunctionCode('a.com"; throw new Error("x"); //');
    expect(() => new Function(`${code}; return handler;`)()).not.toThrow();
    const h = new Function(`${code}; return handler;`)() as (e: { request: Req }) => Redirect;
    expect(h({ request: request() }).statusCode).toBe(301);
  });
});
