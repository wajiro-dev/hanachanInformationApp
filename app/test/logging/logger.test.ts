import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logging/logger.js';

function capture() {
  const lines: string[] = [];
  const logger = createLogger(
    { stage: 'dev', connectionMode: 'local', logLevel: 'info' },
    { write: (s: string) => void lines.push(s) },
  );
  return { logger, parse: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

describe('createLogger', () => {
  it('includes stage and mode in every line', () => {
    const { logger, parse } = capture();
    logger.info('hello');
    expect(parse()[0]).toMatchObject({ stage: 'dev', mode: 'local', msg: 'hello', level: 'info' });
  });

  it('redacts secret-like keys, including nested ones', () => {
    const { logger, parse } = capture();
    logger.info(
      {
        headers: { authorization: 'Bearer x', Cookie: 'a=b', accept: 'text/html' },
        password: 'p',
        apiKey: 'k',
        clientSecret: 's',
        ok: 1,
      },
      'req',
    );
    const line = parse()[0]!;
    expect(line).toMatchObject({
      password: '[Redacted]',
      apiKey: '[Redacted]',
      clientSecret: '[Redacted]',
      ok: 1,
    });
    expect(line.headers).toEqual({
      authorization: '[Redacted]',
      Cookie: '[Redacted]',
      accept: 'text/html',
    });
  });
});
