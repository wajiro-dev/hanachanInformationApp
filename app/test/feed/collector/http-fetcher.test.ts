import { describe, expect, it, vi } from 'vitest';
import { createHttpFetcher } from '../../../src/feed/collector/http-fetcher.js';
import { SOURCE_URLS } from '../../../src/feed/policy.js';

const CONTACT = 'mailto:ops@example.com';
const NEWS = SOURCE_URLS.news;
const SCHEDULE = SOURCE_URLS.schedule;
const ROBOTS = 'https://equal-love.jp/robots.txt';

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

function fakeFetch(handler: Handler) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const impl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

describe('createHttpFetcher.fetchPage', () => {
  it('2xx の本文を返し、User-Agent に連絡先を含める', async () => {
    const { impl, calls } = fakeFetch(() => new Response('<html>ok</html>', { status: 200 }));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    const outcome = await fetcher.fetchPage(NEWS);
    expect(outcome).toEqual({ ok: true, body: '<html>ok</html>' });
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get('user-agent')).toBe(`hanachan-fan-site-feed/1.0 (+${CONTACT})`);
    expect(calls[0]?.init?.redirect).toBe('manual');
    expect(calls[0]?.init?.signal).toBeDefined();
  });

  it('2xx 以外は http_error と status を返し、リトライしない', async () => {
    const { impl, calls } = fakeFetch(() => new Response('x', { status: 503 }));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'http_error', status: 503 });
    expect(calls).toHaveLength(1);
  });

  it('ネットワーク失敗は network', async () => {
    const { impl } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'network' });
  });

  it('タイムアウトは timeout', async () => {
    const { impl } = fakeFetch(() => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'timeout' });
  });

  it('同一ホスト内のリダイレクトは追従する', async () => {
    const { impl, calls } = fakeFetch((url) =>
      url === NEWS ? redirect('/news/') : new Response('moved', { status: 200 }),
    );
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: true, body: 'moved' });
    expect(calls.map((c) => c.url)).toEqual([NEWS, 'https://equal-love.jp/news/']);
  });

  it('他ホストへのリダイレクトは拒否し、そのホストへ接続しない', async () => {
    const { impl, calls } = fakeFetch(() => redirect('https://x.com/hanachan'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'redirect_off_host' });
    expect(calls).toHaveLength(1);
  });

  it('http への降格リダイレクトも拒否する', async () => {
    const { impl } = fakeFetch(() => redirect('http://equal-love.jp/news'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'redirect_off_host' });
  });

  it('紛らわしいホスト名(サフィックス一致)は拒否する', async () => {
    const { impl } = fakeFetch(() => redirect('https://equal-love.jp.evil.example/news'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'redirect_off_host' });
  });

  it('リダイレクト3回目は拒否する(最大2回)', async () => {
    let n = 0;
    const { impl, calls } = fakeFetch(() => redirect(`/news/${++n}`));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'redirect_off_host' });
    expect(calls).toHaveLength(3);
  });

  it('リダイレクト2回までは成功する', async () => {
    let n = 0;
    const { impl } = fakeFetch(() =>
      n++ < 2 ? redirect(`/news/${n}`) : new Response('done', { status: 200 }),
    );
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: true, body: 'done' });
  });

  it('content-length が 2MB 超なら too_large', async () => {
    const { impl } = fakeFetch(
      () =>
        new Response('small', {
          status: 200,
          headers: { 'content-length': String(2 * 1024 * 1024 + 1) },
        }),
    );
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'too_large' });
  });

  it('ストリームの実バイト数が 2MB 超なら too_large', async () => {
    const chunk = new Uint8Array(512 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 10) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });
    const { impl } = fakeFetch(() => new Response(stream, { status: 200 }));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.fetchPage(NEWS)).toEqual({ ok: false, reason: 'too_large' });
    expect(sent).toBeLessThan(10);
  });

  it('ちょうど 2MB は受け入れる', async () => {
    const body = 'a'.repeat(2 * 1024 * 1024);
    const { impl } = fakeFetch(() => new Response(body, { status: 200 }));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    const outcome = await fetcher.fetchPage(SCHEDULE);
    expect(outcome.ok).toBe(true);
  });

  it('定義済み2URL以外(SNS・他ホスト・別パス)は fetch せずに例外を投げる', async () => {
    const { impl, calls } = fakeFetch(() => new Response('x'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    for (const url of [
      'https://x.com/hanachan',
      'https://www.instagram.com/hanachan',
      'http://equal-love.jp/news',
      'https://equal-love.jp/news/detail/1',
      'https://equal-love.jp.evil.example/news',
      'not a url',
    ]) {
      await expect(fetcher.fetchPage(url)).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
  });
});

describe('createHttpFetcher.isAllowed', () => {
  const robotsHandler =
    (robots: Response): Handler =>
    (url) =>
      url === ROBOTS ? robots : new Response('page');

  it('許可されたパスは true、禁止パスは false', async () => {
    const { impl } = fakeFetch(
      robotsHandler(new Response('User-agent: *\nDisallow: /schedule\n', { status: 200 })),
    );
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(true);
    expect(await fetcher.isAllowed(SCHEDULE)).toBe(false);
  });

  it('robots.txt は fetcher ごとに1回だけ取得し、User-Agent を付ける', async () => {
    const { impl, calls } = fakeFetch(robotsHandler(new Response('User-agent: *\nAllow: /\n')));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    await Promise.all([fetcher.isAllowed(NEWS), fetcher.isAllowed(SCHEDULE)]);
    await fetcher.isAllowed(NEWS);
    const robotsCalls = calls.filter((c) => c.url === ROBOTS);
    expect(robotsCalls).toHaveLength(1);
    expect(new Headers(robotsCalls[0]?.init?.headers).get('user-agent')).toContain(CONTACT);
  });

  it('自分の User-Agent 向けの指定を判定に使う', async () => {
    const { impl } = fakeFetch(
      robotsHandler(
        new Response(
          'User-agent: hanachan-fan-site-feed\nDisallow: /news\n\nUser-agent: *\nAllow: /\n',
        ),
      ),
    );
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(false);
    expect(await fetcher.isAllowed(SCHEDULE)).toBe(true);
  });

  it('robots.txt が 404 なら許可', async () => {
    const { impl } = fakeFetch(robotsHandler(new Response('nf', { status: 404 })));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(true);
  });

  it('robots.txt が 5xx なら不許可', async () => {
    const { impl } = fakeFetch(robotsHandler(new Response('err', { status: 503 })));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(false);
  });

  it('robots.txt のネットワーク失敗は不許可', async () => {
    const { impl } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(false);
  });

  it('robots.txt の他ホストへのリダイレクトは不許可', async () => {
    const { impl } = fakeFetch(() => redirect('https://evil.example/robots.txt'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed(NEWS)).toBe(false);
  });

  it('対象外 URL は取得せず false', async () => {
    const { impl, calls } = fakeFetch(() => new Response('User-agent: *\nAllow: /\n'));
    const fetcher = createHttpFetcher({ contact: CONTACT, fetchImpl: impl });
    expect(await fetcher.isAllowed('https://x.com/hanachan')).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
