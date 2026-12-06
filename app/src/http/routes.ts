import { Hono } from 'hono';
import type { AppEnv } from './feature-module.js';

export function createFoundationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/healthz', (c) => c.json({ status: 'ok' }));
  return routes;
}
