import pino, { type Logger } from 'pino';
import type { AppConfig } from '../config/schema.js';

const SECRET_KEY = /authorization|cookie|password|passwd|token|secret|api[-_]?key/i;
// トークン量(inputTokens / outputTokens)は秘密ではないので除外する。
const COUNT_KEY = /^(input|output)Tokens$/;
const CENSOR = '[Redacted]';
const MAX_DEPTH = 8;

function redact(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value !== 'object' || value === null || depth > MAX_DEPTH) return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));
  if (value instanceof Error) {
    return { type: value.name, message: value.message, stack: value.stack };
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      SECRET_KEY.test(k) && !COUNT_KEY.test(k) ? CENSOR : redact(v, depth + 1, seen),
    ]),
  );
}

export function createLogger(
  config: Pick<AppConfig, 'stage' | 'connectionMode' | 'logLevel'>,
  destination?: pino.DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: config.logLevel,
    base: { stage: config.stage, mode: config.connectionMode },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
      log: (object) => redact(object, 0, new WeakSet()) as Record<string, unknown>,
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
