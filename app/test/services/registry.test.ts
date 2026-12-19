import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../src/config/schema.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry, type ServiceDefinition } from '../../src/services/registry.js';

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

function setup(config: AppConfig) {
  const definition = {
    name: 'dummy',
    createLocal: vi.fn(() => ({ kind: 'local' })),
    createAws: vi.fn(() => ({ kind: 'aws' })),
  } satisfies ServiceDefinition<{ kind: string }>;
  const registry = createServiceRegistry({ config, logger: createLogger(config) });
  return { definition, registry };
}

describe('createServiceRegistry', () => {
  it('uses only createLocal in local mode', () => {
    const { definition, registry } = setup(local);
    expect(registry.resolve(definition)).toEqual({ kind: 'local' });
    expect(definition.createAws).not.toHaveBeenCalled();
  });

  it('uses only createAws in aws mode', () => {
    const { definition, registry } = setup(aws);
    expect(registry.resolve(definition)).toEqual({ kind: 'aws' });
    expect(definition.createLocal).not.toHaveBeenCalled();
    expect(definition.createAws).toHaveBeenCalledWith(expect.anything(), aws.aws);
  });

  it('resolves lazily and reuses the instance', () => {
    const { definition, registry } = setup(local);
    expect(definition.createLocal).not.toHaveBeenCalled();
    expect(registry.resolve(definition)).toBe(registry.resolve(definition));
    expect(definition.createLocal).toHaveBeenCalledTimes(1);
  });
});
