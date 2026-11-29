import { z } from 'zod';
import type { SecretProvider } from '../services/secrets.js';

const SETTINGS_SECRET_NAME = 'auth/config';

const authSettingsSchema = z.object({
  region: z.string().min(1),
  userPoolId: z.string().min(1),
  clientId: z.string().min(1),
  cognitoDomain: z.string().min(1),
  redirectUri: z.url(),
  logoutUri: z.url(),
});

export type AuthSettings = z.infer<typeof authSettingsSchema>;

export class AuthSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthSettingsError';
  }
}

export interface AuthSettingsLoader {
  get(): Promise<AuthSettings>;
}

export function createAuthSettingsLoader(secrets: SecretProvider): AuthSettingsLoader {
  let cached: AuthSettings | undefined;
  return {
    async get() {
      if (cached !== undefined) return cached;
      let raw: string;
      try {
        raw = await secrets.getSecret(SETTINGS_SECRET_NAME);
      } catch {
        throw new AuthSettingsError(
          `Auth settings parameter is unavailable: ${SETTINGS_SECRET_NAME}`,
        );
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new AuthSettingsError('Auth settings are not valid JSON');
      }
      const parsed = authSettingsSchema.safeParse(json);
      if (!parsed.success) {
        const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))];
        throw new AuthSettingsError(`Auth settings are invalid: ${fields.join(', ')}`);
      }
      cached = parsed.data;
      return cached;
    },
  };
}
