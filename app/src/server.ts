import { serve } from '@hono/node-server';
import { composeApp } from './compose.js';
import { loadConfig } from './config/load-config.js';
import { createLogger } from './logging/logger.js';

const result = loadConfig(process.env);
if (!result.ok) {
  for (const e of result.error) console.error(`[config:${e.kind}] ${e.name}: ${e.message}`);
  process.exit(1);
}

const config = result.value;
const logger = createLogger(config);
const app = composeApp({ config, logger });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'server started');
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
