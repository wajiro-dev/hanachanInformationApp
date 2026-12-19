import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/load-config.js';

describe('loadConfig', () => {
  it('applies defaults for port and log level', () => {
    const r = loadConfig({ APP_STAGE: 'dev', CONNECTION_MODE: 'local' });
    expect(r).toEqual({
      ok: true,
      value: {
        stage: 'dev',
        connectionMode: 'local',
        port: 8080,
        logLevel: 'info',
        aws: undefined,
      },
    });
  });

  it('reports every missing required name at once', () => {
    const r = loadConfig({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.map((e) => e.name)).toEqual(['APP_STAGE', 'CONNECTION_MODE']);
  });

  it('requires region and prefix in aws mode', () => {
    const r = loadConfig({ APP_STAGE: 'dev', CONNECTION_MODE: 'aws' });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.error.map((e) => e.name)).toEqual([
        'AWS_REGION',
        'SECRETS_PARAMETER_PREFIX',
        'FEED_TABLE_NAME',
        'NOTIFICATION_TABLE_NAME',
        'CHAT_TABLE_NAME',
      ]);
  });

  it('returns aws settings in aws mode', () => {
    const r = loadConfig({
      APP_STAGE: 'prod',
      CONNECTION_MODE: 'aws',
      AWS_REGION: 'ap-northeast-1',
      SECRETS_PARAMETER_PREFIX: '/hanachan/prod/',
      FEED_TABLE_NAME: 'hanachan-prod-feed',
      NOTIFICATION_TABLE_NAME: 'hanachan-prod-notification',
      CHAT_TABLE_NAME: 'hanachan-prod-chat',
      PORT: '3000',
    });
    expect(r.ok && r.value.aws).toEqual({
      region: 'ap-northeast-1',
      secretsPrefix: '/hanachan/prod/',
      feedTableName: 'hanachan-prod-feed',
      notificationTableName: 'hanachan-prod-notification',
      chatTableName: 'hanachan-prod-chat',
    });
    expect(r.ok && r.value.port).toBe(3000);
  });

  it('requires only the table names when other aws variables are set', () => {
    const r = loadConfig({
      APP_STAGE: 'dev',
      CONNECTION_MODE: 'aws',
      AWS_REGION: 'ap-northeast-1',
      SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
    });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.error.map((e) => e.name)).toEqual([
        'FEED_TABLE_NAME',
        'NOTIFICATION_TABLE_NAME',
        'CHAT_TABLE_NAME',
      ]);
  });

  it('requires NOTIFICATION_TABLE_NAME in aws mode', () => {
    const r = loadConfig({
      APP_STAGE: 'dev',
      CONNECTION_MODE: 'aws',
      AWS_REGION: 'ap-northeast-1',
      SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
      FEED_TABLE_NAME: 'hanachan-dev-feed',
      CHAT_TABLE_NAME: 'hanachan-dev-chat',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.map((e) => e.name)).toEqual(['NOTIFICATION_TABLE_NAME']);
  });

  it('requires CHAT_TABLE_NAME in aws mode', () => {
    const r = loadConfig({
      APP_STAGE: 'dev',
      CONNECTION_MODE: 'aws',
      AWS_REGION: 'ap-northeast-1',
      SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
      FEED_TABLE_NAME: 'hanachan-dev-feed',
      NOTIFICATION_TABLE_NAME: 'hanachan-dev-notification',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.map((e) => e.name)).toEqual(['CHAT_TABLE_NAME']);
  });

  it('does not require CHAT_TABLE_NAME in local mode', () => {
    const r = loadConfig({ APP_STAGE: 'dev', CONNECTION_MODE: 'local' });
    expect(r.ok).toBe(true);
  });

  it('does not require FEED_TABLE_NAME in local mode', () => {
    const r = loadConfig({ APP_STAGE: 'dev', CONNECTION_MODE: 'local' });
    expect(r.ok && r.value.aws).toBeUndefined();
  });

  it('forbids prod with local', () => {
    const r = loadConfig({ APP_STAGE: 'prod', CONNECTION_MODE: 'local' });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.error).toEqual([
        expect.objectContaining({ kind: 'forbidden', name: 'CONNECTION_MODE' }),
      ]);
  });

  it('reports invalid values together with missing ones', () => {
    const r = loadConfig({ APP_STAGE: 'staging', PORT: 'abc', LOG_LEVEL: 'loud' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.map((e) => [e.kind, e.name])).toEqual([
        ['invalid', 'APP_STAGE'],
        ['missing', 'CONNECTION_MODE'],
        ['invalid', 'LOG_LEVEL'],
        ['invalid', 'PORT'],
      ]);
    }
  });
});
