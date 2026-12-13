import { describe, expect, it, vi } from 'vitest';
import { createHandler, parseDetectorEnv } from '../../../src/notification/detector/handler.js';
import type { RunDeps, RunSummary } from '../../../src/notification/detector/run-notification.js';

const validEnv = {
  FEED_TABLE_NAME: 'feed-table',
  NOTIFICATION_TABLE_NAME: 'notification-table',
  SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
  SES_FROM_EMAIL: 'noreply@example.com',
  SES_CONFIGURATION_SET: 'config-set',
  SITE_BASE_URL: 'https://example.cloudfront.net',
  SEND_INTERVAL_MS: '1000',
  AWS_REGION: 'ap-northeast-1',
};

const summary = { status: 'completed' } as RunSummary;

describe('parseDetectorEnv', () => {
  it('parses a valid environment', () => {
    expect(parseDetectorEnv(validEnv)).toMatchObject({
      feedTableName: 'feed-table',
      notificationTableName: 'notification-table',
      fromAddress: 'noreply@example.com',
      configurationSet: 'config-set',
      siteBaseUrl: 'https://example.cloudfront.net',
      sendIntervalMs: 1000,
    });
  });

  it.each([
    'FEED_TABLE_NAME',
    'NOTIFICATION_TABLE_NAME',
    'SECRETS_PARAMETER_PREFIX',
    'SES_FROM_EMAIL',
    'SES_CONFIGURATION_SET',
    'SITE_BASE_URL',
    'AWS_REGION',
  ])('fails naming %s when it is missing', (name) => {
    expect(() => parseDetectorEnv({ ...validEnv, [name]: undefined })).toThrow(name);
    expect(() => parseDetectorEnv({ ...validEnv, [name]: '  ' })).toThrow(name);
  });

  it('defaults the send interval and rejects invalid values', () => {
    expect(parseDetectorEnv({ ...validEnv, SEND_INTERVAL_MS: undefined }).sendIntervalMs).toBe(
      1000,
    );
    expect(() => parseDetectorEnv({ ...validEnv, SEND_INTERVAL_MS: 'abc' })).toThrow(
      'SEND_INTERVAL_MS',
    );
    expect(() => parseDetectorEnv({ ...validEnv, SITE_BASE_URL: 'not a url' })).toThrow(
      'SITE_BASE_URL',
    );
  });
});

describe('createHandler', () => {
  it('rejects on a missing variable without building dependencies', async () => {
    const run = vi.fn(async () => summary);
    const build = vi.fn();
    const handler = createHandler({ env: {}, run, buildDeps: build });
    await expect(handler()).rejects.toThrow('FEED_TABLE_NAME');
    expect(build).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('passes the built dependencies to the run procedure', async () => {
    const deps = { marker: true } as unknown as RunDeps;
    const run = vi.fn<(deps: RunDeps) => Promise<RunSummary>>(async () => summary);
    const build = vi.fn(() => deps);
    await createHandler({ env: validEnv, run, buildDeps: build })();
    expect(run).toHaveBeenCalledWith(deps);
    expect(build).toHaveBeenCalledWith(
      expect.objectContaining({ feedTableName: 'feed-table' }),
      undefined,
    );
  });
});
