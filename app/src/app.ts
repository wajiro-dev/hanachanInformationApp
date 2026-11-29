import { Hono, type MiddlewareHandler } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Logger } from 'pino';
import type { AppConfig } from './config/schema.js';
import { createErrorHandler, createNotFoundHandler } from './http/error-handler.js';
import type { AppEnv, FeatureModule } from './http/feature-module.js';
import { requestLog } from './http/request-log.js';
import { createFoundationRoutes } from './http/routes.js';
import type { ServiceRegistry } from './services/registry.js';

export interface CreateAppOptions {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly services: ServiceRegistry;
  readonly gate: MiddlewareHandler<AppEnv>;
  readonly modules: readonly FeatureModule[];
}

export function createApp(options: CreateAppOptions): Hono<AppEnv> {
  const { logger, services, gate, modules } = options;
  const names = new Set<string>();
  for (const module of modules) {
    if (names.has(module.name)) throw new Error(`Duplicate feature module name: ${module.name}`);
    names.add(module.name);
  }

  const app = new Hono<AppEnv>();
  app.use('*', requestLog(logger));
  app.use('*', secureHeaders());
  app.use('*', gate);
  app.route('/', createFoundationRoutes());
  for (const module of modules) module.register(app, services);
  app.notFound(createNotFoundHandler());
  app.onError(createErrorHandler(logger));
  return app;
}
