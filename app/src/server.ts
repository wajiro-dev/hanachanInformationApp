import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config/load-config.js';
import type { FeatureModule } from './http/feature-module.js';
import { createLogger } from './logging/logger.js';
import { createServiceRegistry } from './services/registry.js';

const modules: readonly FeatureModule[] = [];

const result = loadConfig(process.env);
if (!result.ok) {
  for (const e of result.error) console.error(`[config:${e.kind}] ${e.name}: ${e.message}`);
  process.exit(1);
}

const config = result.value;
const logger = createLogger(config);
const services = createServiceRegistry({ config, logger });
const app = createApp({ config, logger, services, modules });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'server started');
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
