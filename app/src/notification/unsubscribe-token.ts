import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SecretProvider } from '../services/secrets.js';

export const UNSUBSCRIBE_SECRET_NAME = 'notification/unsubscribe-secret';

export interface UnsubscribeTokens {
  sign(userId: string): Promise<string>;
  verify(token: string): Promise<{ readonly userId: string } | undefined>;
}

const b64 = (value: Buffer | string): string => Buffer.from(value).toString('base64url');
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function signature(secret: string, userId: string): Buffer {
  return createHmac('sha256', secret).update(`unsubscribe:${userId}`).digest();
}

export function createUnsubscribeTokens(secrets: SecretProvider): UnsubscribeTokens {
  return {
    async sign(userId) {
      const secret = await secrets.getSecret(UNSUBSCRIBE_SECRET_NAME);
      return `${b64(userId)}.${b64(signature(secret, userId))}`;
    },
    async verify(token) {
      const parts = token.split('.');
      const [encodedUser, encodedSignature] = parts;
      if (
        parts.length !== 2 ||
        encodedUser === undefined ||
        encodedSignature === undefined ||
        !BASE64URL.test(encodedUser) ||
        !BASE64URL.test(encodedSignature)
      )
        return undefined;
      const userId = Buffer.from(encodedUser, 'base64url').toString('utf8');
      if (userId === '') return undefined;
      try {
        const secret = await secrets.getSecret(UNSUBSCRIBE_SECRET_NAME);
        const expected = signature(secret, userId);
        const actual = Buffer.from(encodedSignature, 'base64url');
        return actual.length === expected.length && timingSafeEqual(actual, expected)
          ? { userId }
          : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
