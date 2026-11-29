import type { Context, MiddlewareHandler } from 'hono';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/schema.js';
import type { AppEnv, FeatureModule } from '../http/feature-module.js';
import { secretProviderDefinition } from '../services/secrets.js';
import type { ServiceRegistry } from '../services/registry.js';
import { createAuthGate } from './gate.js';
import { authProviderDefinition } from './provider.js';
import { createAuthModule } from './routes.js';
import { createAuthSettingsLoader } from './settings.js';

export { getCurrentUser } from './current-user.js';
export type { CurrentUser } from '../http/feature-module.js';

export interface AuthOptions {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly services: ServiceRegistry;
}

export interface Auth {
  readonly gate: MiddlewareHandler<AppEnv>;
  readonly module: FeatureModule;
}

export function createAuth({ config, logger, services }: AuthOptions): Auth {
  const cookies = { secure: config.connectionMode === 'aws' };
  const provider = services.resolve(authProviderDefinition);
  const allowedOrigin =
    config.connectionMode === 'aws'
      ? (() => {
          const settings = createAuthSettingsLoader(services.resolve(secretProviderDefinition));
          return async () => new URL((await settings.get()).redirectUri).origin;
        })()
      : async (c: Context<AppEnv>) => new URL(c.req.url).origin;
  return {
    gate: createAuthGate({ provider, cookies, logger }),
    module: createAuthModule({ cookies, allowedOrigin, logger }),
  };
}
