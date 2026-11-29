import type { Hono } from 'hono';
import type { ServiceRegistry } from '../services/registry.js';

export interface CurrentUser {
  readonly id: string;
  readonly email: string;
}

export interface AppVariables {
  readonly requestId: string;
  readonly user: CurrentUser | undefined;
}

export type AppEnv = { Variables: AppVariables };

export interface FeatureModule {
  readonly name: string;
  register(app: Hono<AppEnv>, services: ServiceRegistry): void;
}
