import type { Hono } from 'hono';
import type { ServiceRegistry } from '../services/registry.js';

export interface AppVariables {
  readonly requestId: string;
}

export type AppEnv = { Variables: AppVariables };

export interface FeatureModule {
  readonly name: string;
  register(app: Hono<AppEnv>, services: ServiceRegistry): void;
}
