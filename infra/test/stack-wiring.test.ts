import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AuthStack } from '../lib/auth-stack.js';
import { FeedStack } from '../lib/feed-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { authStackName, feedStackName, stackName } from '../lib/stage.js';

function build() {
  const app = new App();
  const foundation = new FoundationStack(app, 'Foundation', {
    stage: 'dev',
    stackName: stackName('dev'),
  });
  const auth = new AuthStack(app, 'Auth', {
    stage: 'dev',
    stackName: authStackName('dev'),
    siteDomainName: foundation.distribution.distributionDomainName,
    googleClientId: 'client.apps.googleusercontent.com',
  });
  const feed = new FeedStack(app, 'Feed', {
    stage: 'dev',
    stackName: feedStackName('dev'),
    webRole: foundation.executionRole,
  });
  return { foundation, auth, feed };
}

describe('foundation and auth stacks together', () => {
  const { foundation, auth, feed } = build();
  const authTemplate = JSON.stringify(Template.fromStack(auth).toJSON());

  it('exposes the foundation distribution for the auth stack', () => {
    expect(foundation.distribution.distributionDomainName).toBeDefined();
  });

  it('builds the callback and logout URLs from the foundation domain', () => {
    expect(authTemplate).toContain('Fn::ImportValue');
    expect(authTemplate).toContain('/auth/callback');
    expect(authTemplate).toContain('/login');
    expect(authTemplate).not.toContain('d111111abcdef8');
  });

  it('keeps the dependency one way: auth depends on foundation, not the reverse', () => {
    expect(auth.dependencies).toContain(foundation);
    expect(foundation.dependencies).not.toContain(auth);
  });

  it('keeps the feed dependency one way: feed depends on foundation, not the reverse', () => {
    Template.fromStack(feed);
    expect(feed.dependencies).toContain(foundation);
    expect(foundation.dependencies).not.toContain(feed);
  });

  it('grants the foundation role only read access to the feed table, from the feed stack', () => {
    const foundationJson = JSON.stringify(Template.fromStack(foundation).toJSON());
    expect(foundationJson).not.toContain('dynamodb:');
    const feedJson = JSON.stringify(Template.fromStack(feed).toJSON());
    expect(feedJson).toContain('dynamodb:GetItem');
    for (const w of ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem']) {
      const web = Object.values(Template.fromStack(feed).findResources('AWS::IAM::Policy')).filter(
        (p) => JSON.stringify(p).includes('Fn::ImportValue'),
      );
      expect(JSON.stringify(web)).not.toContain(w);
    }
  });

  it('leaves the foundation template unchanged apart from the exported domain and role ARN', () => {
    const standalone = Template.fromStack(
      new FoundationStack(new App(), 'Foundation', { stage: 'dev', stackName: stackName('dev') }),
    ).toJSON() as { Resources: Record<string, unknown>; Outputs?: Record<string, unknown> };
    const wired = Template.fromStack(foundation).toJSON() as typeof standalone;
    expect(wired.Resources).toEqual(standalone.Resources);
    const added = Object.keys(wired.Outputs ?? {}).filter(
      (k) => !(k in (standalone.Outputs ?? {})),
    );
    // 公開ドメイン(認証用)と実行ロール ARN(フィード用)の 2 件のみ
    expect(added).toHaveLength(2);
    for (const k of added) expect(k).toMatch(/ExportsOutput/);
  });
});
