import type { Logger } from 'pino';
import type { AppConfig, AwsSettings } from '../config/schema.js';

export interface ServiceContext {
  readonly config: AppConfig;
  readonly logger: Logger;
}

export interface ServiceDefinition<T> {
  readonly name: string;
  createLocal(context: ServiceContext): T;
  createAws(context: ServiceContext, aws: AwsSettings): T;
}

export interface ServiceRegistry {
  resolve<T>(definition: ServiceDefinition<T>): T;
}

export function createServiceRegistry(context: ServiceContext): ServiceRegistry {
  const instances = new Map<ServiceDefinition<unknown>, unknown>();
  return {
    resolve<T>(definition: ServiceDefinition<T>): T {
      if (instances.has(definition)) return instances.get(definition) as T;
      const { connectionMode, aws } = context.config;
      let instance: T;
      if (connectionMode === 'local') {
        instance = definition.createLocal(context);
      } else {
        if (aws === undefined) {
          throw new Error(`AWS settings are required to resolve service "${definition.name}"`);
        }
        instance = definition.createAws(context, aws);
      }
      instances.set(definition, instance);
      return instance;
    },
  };
}
