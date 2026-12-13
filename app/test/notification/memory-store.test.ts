import { createMemoryNotificationStore } from '../../src/notification/memory-store.js';
import { describeStoreContract } from './store-contract.js';

describeStoreContract('memory store', createMemoryNotificationStore);
