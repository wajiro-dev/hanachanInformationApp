import { z } from 'zod';

export const stageSchema = z.enum(['dev', 'prod']);
export const connectionModeSchema = z.enum(['local', 'aws']);
export const logLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);

export type Stage = z.infer<typeof stageSchema>;
export type ConnectionMode = z.infer<typeof connectionModeSchema>;
export type LogLevel = z.infer<typeof logLevelSchema>;

export interface AwsSettings {
  readonly region: string;
  readonly secretsPrefix: string;
  readonly feedTableName: string;
  readonly notificationTableName: string;
  readonly chatTableName: string;
}

export interface AppConfig {
  readonly stage: Stage;
  readonly connectionMode: ConnectionMode;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly aws: AwsSettings | undefined;
}

export interface ConfigError {
  readonly kind: 'missing' | 'invalid' | 'forbidden';
  readonly name: string;
  readonly message: string;
}

export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };
