import type { FeatureModule } from '../http/feature-module.js';
import { createChatModule, type ChatModuleOptions } from './routes.js';

export { createChatModule, CHAT_PAGE_PATH } from './routes.js';
export type { ChatModuleOptions } from './routes.js';
export { encodeEvent } from './events.js';
export type { ChatStreamEvent, ChatRejection, ChatRequest } from './types.js';

export interface Chat {
  readonly module: FeatureModule;
}

export function createChat(options: ChatModuleOptions): Chat {
  return { module: createChatModule(options) };
}
