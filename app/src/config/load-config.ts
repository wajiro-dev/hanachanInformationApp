import type { z } from 'zod';
import {
  connectionModeSchema,
  logLevelSchema,
  stageSchema,
  type AppConfig,
  type AwsSettings,
  type ConfigError,
  type Result,
} from './schema.js';

type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_PORT = 8080;

export function loadConfig(env: Env): Result<AppConfig, readonly ConfigError[]> {
  const errors: ConfigError[] = [];

  const read = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value === undefined || value === '' ? undefined : value;
  };

  const parse = <T>(
    name: string,
    schema: z.ZodType<T>,
    options: { required: true } | { fallback: T },
  ) => {
    const raw = read(name);
    if (raw === undefined) {
      if ('fallback' in options) return options.fallback;
      errors.push({ kind: 'missing', name, message: `${name} is required` });
      return undefined;
    }
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    errors.push({
      kind: 'invalid',
      name,
      message: `${name} has an invalid value: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
    });
    return undefined;
  };

  const stage = parse('APP_STAGE', stageSchema, { required: true });
  const connectionMode = parse('CONNECTION_MODE', connectionModeSchema, { required: true });
  const logLevel = parse('LOG_LEVEL', logLevelSchema, { fallback: 'info' as const });
  const portRaw = read('PORT');
  let port = DEFAULT_PORT;
  if (portRaw !== undefined) {
    const n = Number(portRaw);
    if (/^\d+$/.test(portRaw) && n >= 1 && n <= 65535) port = n;
    else
      errors.push({
        kind: 'invalid',
        name: 'PORT',
        message: 'PORT must be an integer between 1 and 65535',
      });
  }

  let aws: AwsSettings | undefined;
  if (connectionMode === 'aws') {
    const region = read('AWS_REGION');
    const secretsPrefix = read('SECRETS_PARAMETER_PREFIX');
    const feedTableName = read('FEED_TABLE_NAME');
    const notificationTableName = read('NOTIFICATION_TABLE_NAME');
    const chatTableName = read('CHAT_TABLE_NAME');
    for (const [name, value] of [
      ['AWS_REGION', region],
      ['SECRETS_PARAMETER_PREFIX', secretsPrefix],
      ['FEED_TABLE_NAME', feedTableName],
      ['NOTIFICATION_TABLE_NAME', notificationTableName],
      ['CHAT_TABLE_NAME', chatTableName],
    ] as const) {
      if (value === undefined)
        errors.push({
          kind: 'missing',
          name,
          message: `${name} is required when CONNECTION_MODE is aws`,
        });
    }
    if (
      region !== undefined &&
      secretsPrefix !== undefined &&
      feedTableName !== undefined &&
      notificationTableName !== undefined &&
      chatTableName !== undefined
    )
      aws = { region, secretsPrefix, feedTableName, notificationTableName, chatTableName };
  }

  if (stage === 'prod' && connectionMode === 'local') {
    errors.push({
      kind: 'forbidden',
      name: 'CONNECTION_MODE',
      message: 'CONNECTION_MODE=local is not allowed when APP_STAGE is prod',
    });
  }

  if (
    errors.length > 0 ||
    stage === undefined ||
    connectionMode === undefined ||
    logLevel === undefined
  ) {
    return { ok: false, error: errors };
  }
  return { ok: true, value: { stage, connectionMode, port, logLevel, aws } };
}
