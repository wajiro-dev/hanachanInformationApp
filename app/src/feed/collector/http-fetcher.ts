import robotsParser from 'robots-parser';
import { ALLOWED_HOST, SOURCE_URLS } from '../policy.js';

export type FetchOutcome =
  | { readonly ok: true; readonly body: string }
  | {
      readonly ok: false;
      readonly reason: 'network' | 'timeout' | 'http_error' | 'too_large' | 'redirect_off_host';
      readonly status?: number;
    };

export interface HttpFetcher {
  fetchPage(url: string): Promise<FetchOutcome>;
  isAllowed(url: string): Promise<boolean>; // robots.txt を実行ごとに1回取得して判定
}

const ROBOTS_URL = `https://${ALLOWED_HOST}/robots.txt`;
const FETCHABLE_URLS: ReadonlySet<string> = new Set(Object.values(SOURCE_URLS));
const PRODUCT_TOKEN = 'hanachan-fan-site-feed';
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 2;

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
}

function isSameHostHttps(url: URL): boolean {
  return url.protocol === 'https:' && url.hostname === ALLOWED_HOST && url.port === '';
}

async function readLimited(response: Response): Promise<string | 'too_large'> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return 'too_large';
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return 'too_large';
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

/**
 * 取得できる URL は policy.ts の2 URL(fetchPage)と robots.txt(isAllowed)だけ。
 * それ以外を fetchPage に渡すのは呼び出し側のバグなので、外部アクセスせずに例外を投げる。
 * isAllowed は対象外 URL に対して false を返す。
 */
export function createHttpFetcher(options: {
  readonly contact: string;
  readonly fetchImpl?: typeof fetch;
}): HttpFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const userAgent = `${PRODUCT_TOKEN}/1.0 (+${options.contact})`;

  async function request(startUrl: string): Promise<FetchOutcome> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      let current = startUrl;
      for (let redirects = 0; ; redirects += 1) {
        const response = await fetchImpl(current, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers: { 'user-agent': userAgent, accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' },
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          const location = response.headers.get('location');
          if (location === null || redirects >= MAX_REDIRECTS) {
            return { ok: false, reason: 'redirect_off_host' };
          }
          let next: URL;
          try {
            next = new URL(location, current);
          } catch {
            return { ok: false, reason: 'redirect_off_host' };
          }
          if (!isSameHostHttps(next)) return { ok: false, reason: 'redirect_off_host' };
          current = next.href;
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          await response.body?.cancel().catch(() => undefined);
          return { ok: false, reason: 'http_error', status: response.status };
        }
        const body = await readLimited(response);
        if (body === 'too_large') return { ok: false, reason: 'too_large' };
        return { ok: true, body };
      }
    } catch (error) {
      if (isTimeoutError(error) || signal.aborted) return { ok: false, reason: 'timeout' };
      return { ok: false, reason: 'network' };
    }
  }

  let robotsPromise: Promise<ReturnType<typeof robotsParser> | null> | undefined;

  function loadRobots(): Promise<ReturnType<typeof robotsParser> | null> {
    robotsPromise ??= (async () => {
      const outcome = await request(ROBOTS_URL);
      if (outcome.ok) return robotsParser(ROBOTS_URL, outcome.body);
      // 404 などクライアントエラーは「禁止なし」。5xx・ネットワーク失敗などは保守的に不許可
      if (outcome.reason === 'http_error' && outcome.status !== undefined && outcome.status < 500) {
        return robotsParser(ROBOTS_URL, '');
      }
      return null;
    })();
    return robotsPromise;
  }

  return {
    async fetchPage(url) {
      if (!FETCHABLE_URLS.has(url)) {
        throw new Error(`fetchPage: URL is not an allowed source: ${url}`);
      }
      return request(url);
    },
    async isAllowed(url) {
      if (!FETCHABLE_URLS.has(url)) return false;
      const robots = await loadRobots();
      if (robots === null) return false;
      return robots.isAllowed(url, PRODUCT_TOKEN) !== false;
    },
  };
}
