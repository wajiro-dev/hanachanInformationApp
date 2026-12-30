import { Hono } from 'hono';
import { APP_CSS, APP_CSS_PATH } from '../views/styles.js';
import type { AppEnv } from './feature-module.js';

export function createFoundationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/healthz', (c) => c.json({ status: 'ok' }));
  routes.get(APP_CSS_PATH, (c) => {
    c.header('cache-control', 'public, max-age=31536000, immutable');
    return c.body(APP_CSS, 200, { 'content-type': 'text/css; charset=utf-8' });
  });
  return routes;
}
