import type { Context } from 'hono';
import type { AppEnv, CurrentUser } from '../http/feature-module.js';

export function getCurrentUser(c: Context<AppEnv>): CurrentUser {
  const user = c.get('user');
  if (user === undefined) throw new Error('No authenticated user is available on this route');
  return user;
}
