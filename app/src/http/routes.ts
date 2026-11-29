import { Hono } from 'hono';
import { renderTopPage } from '../views/top-page.js';
import type { AppEnv } from './feature-module.js';

export function createFoundationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/', (c) => c.html(renderTopPage(c.get('user'))));
  routes.get('/healthz', (c) => c.json({ status: 'ok' }));
  return routes;
}
