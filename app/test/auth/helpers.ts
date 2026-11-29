import { Hono } from 'hono';
import { createAuthGate } from '../../src/auth/gate.js';
import { LOCAL_CODE } from '../../src/auth/local-provider.js';
import type { AuthProvider } from '../../src/auth/provider.js';
import { authProviderDefinition } from '../../src/auth/provider.js';
import { createAuthModule } from '../../src/auth/routes.js';
import type { AuthTokens } from '../../src/auth/types.js';
import type { AppConfig } from '../../src/config/schema.js';
import type { AppEnv } from '../../src/http/feature-module.js';
import { createLogger } from '../../src/logging/logger.js';
import { createServiceRegistry, type ServiceRegistry } from '../../src/services/registry.js';

export const EMAIL = 'fan@example.com';
export const PASSWORD = 'Abcdefgh12';
export const ORIGIN = 'http://localhost';

const config: AppConfig = {
  stage: 'dev',
  connectionMode: 'local',
  port: 8080,
  logLevel: 'debug',
  aws: undefined,
};

export function setupAuthApp(override?: (base: AuthProvider) => AuthProvider) {
  const lines: string[] = [];
  const logger = createLogger(config, { write: (s: string) => void lines.push(s) });
  const registry = createServiceRegistry({ config, logger });
  const base: AuthProvider = registry.resolve(authProviderDefinition);
  const provider = override ? override(base) : base;
  const services: ServiceRegistry = override
    ? { resolve: <T>() => provider as unknown as T }
    : registry;
  const app = new Hono<AppEnv>();
  app.use('*', createAuthGate({ provider, cookies: { secure: false }, logger }));
  createAuthModule({
    cookies: { secure: false },
    allowedOrigin: async (c) => new URL(c.req.url).origin,
    logger,
  }).register(app, services);
  app.get('/secret', (c) => c.json({ user: c.get('user') ?? null }));
  return { app, provider, services, logs: () => lines.join('\n') };
}

export function cookieOf(tokens: AuthTokens): string {
  return `hn_id=${tokens.idToken}; hn_at=${tokens.accessToken}; hn_rt=${tokens.refreshToken}`;
}

export async function registerUser(provider: AuthProvider, email = EMAIL, password = PASSWORD) {
  await provider.signUp({ email, password });
  await provider.confirmSignUp({ email, code: LOCAL_CODE });
}

export async function loginTokens(provider: AuthProvider): Promise<AuthTokens> {
  await registerUser(provider);
  const res = await provider.signIn({ email: EMAIL, password: PASSWORD });
  if (!res.ok) throw new Error('sign in failed');
  return res.value;
}

export function postJson(app: Hono<AppEnv>, path: string, body: unknown, cookie?: string) {
  return app.request(path, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

export function parseCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(';');
    const [name, ...rest] = (pair ?? '').split('=');
    if (name) out[name] = rest.join('=');
  }
  return out;
}
