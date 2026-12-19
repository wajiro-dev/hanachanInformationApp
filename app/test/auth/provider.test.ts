import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry } from '../../src/services/registry.js';

const spies = vi.hoisted(() => ({ local: vi.fn(), cognito: vi.fn() }));

vi.mock('../../src/auth/local-provider.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/local-provider.js')>();
  return {
    ...actual,
    createLocalAuthProvider: (...args: Parameters<typeof actual.createLocalAuthProvider>) => {
      spies.local();
      return actual.createLocalAuthProvider(...args);
    },
  };
});

vi.mock('../../src/auth/cognito-provider.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/cognito-provider.js')>();
  return {
    ...actual,
    createCognitoAuthProvider: (...args: Parameters<typeof actual.createCognitoAuthProvider>) => {
      spies.cognito();
      return actual.createCognitoAuthProvider(...args);
    },
  };
});

const { authProviderDefinition } = await import('../../src/auth/provider.js');

const base = { stage: 'dev', port: 8080, logLevel: 'error' } as const;
const local: AppConfig = { ...base, connectionMode: 'local', aws: undefined };
const aws: AppConfig = {
  ...base,
  connectionMode: 'aws',
  aws: {
    region: 'ap-northeast-1',
    secretsPrefix: '/hanachan/dev/',
    feedTableName: 'hanachan-dev-feed',
    notificationTableName: 'hanachan-dev-notification',
    chatTableName: 'hanachan-dev-chat',
  },
};

function registry(config: AppConfig) {
  return createServiceRegistry({ config, logger: createLogger(config) });
}

describe('authProviderDefinition', () => {
  beforeEach(() => {
    spies.local.mockClear();
    spies.cognito.mockClear();
  });

  it('resolves only the local provider in local mode', () => {
    const provider = registry(local).resolve(authProviderDefinition);
    expect(typeof provider.signIn).toBe('function');
    expect(spies.local).toHaveBeenCalledTimes(1);
    expect(spies.cognito).not.toHaveBeenCalled();
  });

  it('resolves only the Cognito provider in aws mode without any network call', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const provider = registry(aws).resolve(authProviderDefinition);
    expect(typeof provider.signIn).toBe('function');
    expect(spies.cognito).toHaveBeenCalledTimes(1);
    expect(spies.local).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('reuses the instance within one registry', () => {
    const reg = registry(local);
    expect(reg.resolve(authProviderDefinition)).toBe(reg.resolve(authProviderDefinition));
    expect(spies.local).toHaveBeenCalledTimes(1);
  });
});
