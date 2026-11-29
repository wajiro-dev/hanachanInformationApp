import { GetParameterCommand, ParameterNotFound, SSMClient } from '@aws-sdk/client-ssm';
import type { ServiceDefinition } from './registry.js';

export interface SecretProvider {
  getSecret(name: string): Promise<string>;
}

export class SecretNotFoundError extends Error {
  readonly secretName: string;

  constructor(secretName: string) {
    super(`Secret not found: ${secretName}`);
    this.name = 'SecretNotFoundError';
    this.secretName = secretName;
  }
}

const VALID_NAME = /^[A-Za-z0-9_\-/]+$/;

function assertValidName(name: string): void {
  if (!VALID_NAME.test(name)) {
    throw new TypeError(
      'Secret name may only contain letters, digits, hyphens, underscores and slashes',
    );
  }
}

export function localEnvName(name: string): string {
  return `SECRET_${name.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
}

export function createLocalSecretProvider(
  env: Readonly<Record<string, string | undefined>>,
): SecretProvider {
  return {
    async getSecret(name) {
      assertValidName(name);
      const value = env[localEnvName(name)];
      if (value === undefined || value === '') throw new SecretNotFoundError(name);
      return value;
    },
  };
}

export interface SsmLike {
  send(
    command: GetParameterCommand,
  ): Promise<{ Parameter?: { Value?: string | undefined } | undefined }>;
}

export function createAwsSecretProvider(client: SsmLike, prefix: string): SecretProvider {
  const cache = new Map<string, string>();
  return {
    async getSecret(name) {
      assertValidName(name);
      const cached = cache.get(name);
      if (cached !== undefined) return cached;
      const fullName = `${prefix}${name}`;
      let value: string | undefined;
      try {
        const res = await client.send(
          new GetParameterCommand({ Name: fullName, WithDecryption: true }),
        );
        value = res.Parameter?.Value;
      } catch (err) {
        if (err instanceof ParameterNotFound) throw new SecretNotFoundError(name);
        throw err;
      }
      if (value === undefined || value === '') throw new SecretNotFoundError(name);
      cache.set(name, value);
      return value;
    },
  };
}

export const secretProviderDefinition: ServiceDefinition<SecretProvider> = {
  name: 'secrets',
  createLocal: () => createLocalSecretProvider(process.env),
  createAws: (_context, aws) =>
    createAwsSecretProvider(new SSMClient({ region: aws.region }), aws.secretsPrefix),
};
