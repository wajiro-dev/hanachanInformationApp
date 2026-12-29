import { describe, expect, it } from 'vitest';
import { createMemoryUsageLimiter } from '../../src/chatbot/memory-limiter.js';
import { usageLimiterDefinition } from '../../src/chatbot/limiter.js';
import { describeUsageLimiterContract, limits, T0 } from './limiter-contract.js';

describeUsageLimiterContract('memory', () => createMemoryUsageLimiter());

describe('usageLimiterDefinition', () => {
  it('has a name and creates a working limiter locally', async () => {
    expect(usageLimiterDefinition.name).toBe('usage-limiter');
    const l = usageLimiterDefinition.createLocal({} as never);
    expect(await l.admit('u', T0, limits())).toEqual({ kind: 'admitted' });
  });
});
