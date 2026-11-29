import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../http/feature-module.js';

export function createSameOriginGuard(
  allowedOrigin: (c: Context<AppEnv>) => Promise<string>,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const contentType = c.req.header('content-type') ?? '';
    const isJson = contentType.split(';')[0]?.trim().toLowerCase() === 'application/json';
    const origin = c.req.header('origin');
    if (!isJson || origin === undefined || origin !== (await allowedOrigin(c))) {
      return c.json(
        {
          ok: false,
          error: { kind: 'forbidden', message: 'リクエストを受け付けられませんでした。' },
        },
        403,
      );
    }
    await next();
  };
}
