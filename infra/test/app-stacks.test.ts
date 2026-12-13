import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { createStacks } from '../lib/app-stacks.js';

const context = (extra: Record<string, string> = {}) =>
  new App({
    context: { stage: 'dev', googleClientId: 'client.apps.googleusercontent.com', ...extra },
  });

describe('createStacks', () => {
  it(
    'creates the notification stack alongside the three existing stacks',
    { timeout: 60_000 },
    () => {
      const stacks = createStacks(context({ sesFromEmail: 'noreply@example.com' }));
      expect(
        [stacks.foundation, stacks.auth, stacks.feed, stacks.notification].map((s) => s.stackName),
      ).toEqual([
        'HanachanFoundation-dev',
        'HanachanAuth-dev',
        'HanachanFeed-dev',
        'HanachanNotification-dev',
      ]);
      expect(stacks.notification.detector).toBeDefined();
    },
  );

  it('builds only the table when no sender address is given', () => {
    const stacks = createStacks(context());
    expect(stacks.notification.detector).toBeUndefined();
    expect(stacks.notification.deliveryEvents).toBeUndefined();
  });

  it('fails clearly when the SES region differs from the deploy region', () => {
    const app = context({ sesFromEmail: 'noreply@example.com', sesRegion: 'us-east-1' });
    expect(() => createStacks(app, { deployRegion: 'ap-northeast-1' })).toThrow(
      /sesRegion.*us-east-1/,
    );
  });

  it('accepts a matching or unspecified SES region', () => {
    expect(() =>
      createStacks(context({ sesRegion: 'ap-northeast-1' }), { deployRegion: 'ap-northeast-1' }),
    ).not.toThrow();
    expect(() => createStacks(context(), { deployRegion: 'ap-northeast-1' })).not.toThrow();
  });
});
