import { App, Stack, Stage } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { createStacks } from '../lib/app-stacks.js';

const ACCOUNT = '123456789012';
const REGION = 'ap-northeast-1';
const DOMAIN = { domainName: 'hanachan-info.com', hostedZoneId: 'Z03396403R99TC44CS32T' };
const deploy = { deployAccount: ACCOUNT, deployRegion: REGION };

const context = (extra: Record<string, string> = {}, stage = 'dev') =>
  new App({
    context: { stage, googleClientId: 'client.apps.googleusercontent.com', ...extra },
  });

describe('createStacks without a custom domain', { timeout: 60_000 }, () => {
  it('creates the four stacks as before, with no domain stacks', () => {
    const stacks = createStacks(context({ sesFromEmail: 'noreply@example.com' }));
    expect(stacks.domain).toBeUndefined();
    expect(stacks.certificateStack).toBeUndefined();
    expect(stacks.domainStack).toBeUndefined();
    expect(
      [stacks.foundation, stacks.auth, stacks.feed, stacks.notification].map((s) => s.stackName),
    ).toEqual([
      'HanachanFoundation-dev',
      'HanachanAuth-dev',
      'HanachanFeed-dev',
      'HanachanNotification-dev',
    ]);
    expect(stacks.notification.detector).toBeDefined();
  });

  it('builds only the notification table when no sender address is given', () => {
    const stacks = createStacks(context());
    expect(stacks.notification.detector).toBeUndefined();
    expect(stacks.notification.deliveryEvents).toBeUndefined();
  });

  it('keeps the CloudFront domain for URLs', () => {
    const stacks = createStacks(context({ sesFromEmail: 'noreply@example.com' }));
    expect(JSON.stringify(Template.fromStack(stacks.auth).toJSON())).toContain(
      'ExportsOutputFnGetAttDistribution',
    );
  });
});

describe('createStacks with a custom domain', { timeout: 120_000 }, () => {
  const legacy = createStacks(context({ ...DOMAIN, sesFromEmail: 'old@example.com' }), deploy);
  const switched = createStacks(
    context({ ...DOMAIN, domainSender: 'true', sesFromEmail: 'old@example.com' }),
    deploy,
  );
  const legacyAuth = JSON.stringify(Template.fromStack(legacy.auth).toJSON());
  const switchedAuth = JSON.stringify(Template.fromStack(switched.auth).toJSON());

  it('adds the certificate and domain stacks with concrete environments', () => {
    expect(legacy.certificateStack?.stackName).toBe('HanachanDomainCert-dev');
    expect(legacy.certificateStack?.region).toBe('us-east-1');
    expect(legacy.domainStack?.stackName).toBe('HanachanDomain-dev');
    for (const stack of [legacy.foundation, legacy.auth, legacy.feed, legacy.notification])
      expect(stack.region).toBe(REGION);
  });

  it('points login URLs and mail links at the host name, even before the sender switch', () => {
    expect(legacyAuth).toContain('https://dev.hanachan-info.com/auth/callback');
    expect(legacyAuth).toContain('https://dev.hanachan-info.com/login');
    Template.fromStack(legacy.notification).hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'hanachan-dev-notification-detector',
      Environment: {
        Variables: Match.objectLike({
          SITE_BASE_URL: 'https://dev.hanachan-info.com',
          SES_FROM_EMAIL: 'old@example.com',
        }),
      },
    });
  });

  it('keeps the previous sender until the switch is requested', () => {
    expect(legacyAuth).toContain('old@example.com');
    expect(legacyAuth).not.toContain('noreply@dev.hanachan-info.com');
  });

  it('switches both mail senders to the domain address when requested', () => {
    expect(switchedAuth).toContain('noreply@dev.hanachan-info.com');
    expect(switchedAuth).toContain('identity/dev.hanachan-info.com');
    expect(switchedAuth).not.toContain('old@example.com');
    Template.fromStack(switched.notification).hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          SES_FROM_EMAIL: 'noreply@dev.hanachan-info.com',
          SITE_BASE_URL: 'https://dev.hanachan-info.com',
        }),
      },
    });
  });

  it('orders the domain stack before auth and notification only when switching', () => {
    const dependsOnDomain = (stack: { dependencies: unknown[] }, domainStack: unknown) =>
      stack.dependencies.includes(domainStack);
    expect(dependsOnDomain(switched.auth, switched.domainStack)).toBe(true);
    expect(dependsOnDomain(switched.notification, switched.domainStack)).toBe(true);
    expect(dependsOnDomain(legacy.auth, legacy.domainStack)).toBe(false);
    expect(dependsOnDomain(switched.domainStack!, switched.auth)).toBe(false);
    expect(dependsOnDomain(switched.domainStack!, switched.notification)).toBe(false);
  });
});

describe('createStacks chat stack', { timeout: 180_000 }, () => {
  const plain = createStacks(context({ sesFromEmail: 'noreply@example.com' }));
  const withDomain = createStacks(
    context({ ...DOMAIN, domainSender: 'true', sesFromEmail: 'old@example.com' }),
    deploy,
  );
  const others = (s: typeof plain) => [s.foundation, s.auth, s.feed, s.notification];
  // 参照による依存はシンセサイズ時に確定するため、組み立て結果(アセンブリ)の依存関係で確かめる
  const dependencyNames = (stack: Stack) =>
    Stage.of(stack)!
      .synth()
      .getStackByName(stack.stackName)
      .dependencies.map((d) => d.id)
      .filter((id) => !id.endsWith('.assets'));

  it('creates the chat stack named by convention', () => {
    expect(plain.chat.stackName).toBe('HanachanChat-dev');
    expect(plain.chat.modelId).toBe('jp.anthropic.claude-haiku-4-5-20251001-v1:0');
  });

  it('depends only on the foundation stack', () => {
    expect(dependencyNames(plain.chat)).toEqual(['Foundation']);
    expect(dependencyNames(withDomain.chat)).toEqual(['Foundation']);
    expect(withDomain.chat.region).toBe(REGION);
  });

  it('is not depended on by any other stack (no cycle)', () => {
    for (const s of [plain, withDomain]) {
      const stacks = [...others(s), s.domainStack, s.certificateStack].filter(
        (stack) => stack !== undefined,
      );
      for (const stack of stacks) expect(dependencyNames(stack)).not.toContain('Chat');
    }
  });

  it('keeps existing stacks free of chat resources', () => {
    for (const stack of others(plain)) {
      const json = JSON.stringify(Template.fromStack(stack).toJSON());
      expect(json).not.toContain('AWS::Bedrock::Guardrail');
    }
    expect(dependencyNames(plain.foundation)).toEqual([]);
    expect(dependencyNames(plain.feed)).toEqual(['Foundation']);
  });

  it('accepts the chatModelId context and rejects non-Japan profiles', () => {
    const custom = createStacks(
      context({ chatModelId: 'jp.anthropic.claude-sonnet-4-5-20250929-v1:0' }),
    );
    expect(custom.chat.modelId).toBe('jp.anthropic.claude-sonnet-4-5-20250929-v1:0');
    expect(() => createStacks(context({ chatModelId: 'us.anthropic.claude-x-v1:0' }))).toThrow(
      'chatModelId',
    );
  });
});

describe('createStacks configuration errors', { timeout: 60_000 }, () => {
  it('refuses the sender switch without a domain', () => {
    expect(() => createStacks(context({ domainSender: 'true' }), deploy)).toThrow('domainSender');
  });

  it('names the missing item for an incomplete domain', () => {
    expect(() => createStacks(context({ domainName: 'hanachan-info.com' }), deploy)).toThrow(
      'hostedZoneId',
    );
  });

  it('requires the deploy account and region when a domain is set', () => {
    expect(() => createStacks(context(DOMAIN))).toThrow('CDK_DEFAULT_REGION');
    expect(() => createStacks(context(DOMAIN), { deployRegion: REGION })).toThrow(
      'CDK_DEFAULT_ACCOUNT',
    );
  });

  it('fails clearly when the SES region differs from the deploy region', () => {
    const app = context({ sesFromEmail: 'noreply@example.com', sesRegion: 'us-east-1' });
    expect(() => createStacks(app, { deployRegion: REGION })).toThrow(/sesRegion.*us-east-1/);
  });

  it('accepts a matching or unspecified SES region', () => {
    expect(() =>
      createStacks(context({ sesRegion: REGION }), { deployRegion: REGION }),
    ).not.toThrow();
    expect(() => createStacks(context(), { deployRegion: REGION })).not.toThrow();
  });
});
