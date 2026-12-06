import { Hono } from 'hono';
import { renderTopPage, SITE_NAME } from '../views/top-page.js';
import type { AppEnv } from './feature-module.js';

export function createFoundationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/', (c) => c.html(renderTopPage(c.get('user'), `<h1>${SITE_NAME}</h1>`)));
  routes.get('/healthz', (c) => c.json({ status: 'ok' }));
  return routes;
}
