import type { ErrorHandler, NotFoundHandler } from 'hono';
import type { Logger } from 'pino';
import type { AppEnv } from './feature-module.js';

export function createNotFoundHandler(): NotFoundHandler<AppEnv> {
  return (c) => c.json({ error: 'not_found' }, 404);
}

export function createErrorHandler(logger: Logger): ErrorHandler<AppEnv> {
  return (err, c) => {
    const requestId = c.get('requestId');
    logger.error(
      { requestId, errorName: err.name, errorMessage: err.message, stack: err.stack },
      'unhandled error',
    );
    return c.json({ error: 'internal_error', requestId }, 500);
  };
}
