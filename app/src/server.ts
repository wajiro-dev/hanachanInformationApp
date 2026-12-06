import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createAuth } from './auth/index.js';
import { createFeed } from './feed/index.js';
import { loadConfig } from './config/load-config.js';
import { createLogger } from './logging/logger.js';
import { createServiceRegistry } from './services/registry.js';

const result = loadConfig(process.env);
if (!result.ok) {
  for (const e of result.error) console.error(`[config:${e.kind}] ${e.name}: ${e.message}`);
  process.exit(1);
}

const config = result.value;
const logger = createLogger(config);
const services = createServiceRegistry({ config, logger });
const auth = createAuth({ config, logger, services });
const feed = createFeed({ logger });
const app = createApp({
  config,
  logger,
  services,
  gate: auth.gate,
  modules: [auth.module, feed.module],
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'server started');
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
