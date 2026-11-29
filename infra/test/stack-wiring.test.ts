import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AuthStack } from '../lib/auth-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { authStackName, stackName } from '../lib/stage.js';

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
  return { foundation, auth };
}

describe('foundation and auth stacks together', () => {
  const { foundation, auth } = build();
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

  it('leaves the foundation template unchanged apart from the exported domain', () => {
    const standalone = Template.fromStack(
      new FoundationStack(new App(), 'Foundation', { stage: 'dev', stackName: stackName('dev') }),
    ).toJSON() as { Resources: Record<string, unknown>; Outputs?: Record<string, unknown> };
    const wired = Template.fromStack(foundation).toJSON() as typeof standalone;
    expect(wired.Resources).toEqual(standalone.Resources);
    const added = Object.keys(wired.Outputs ?? {}).filter(
      (k) => !(k in (standalone.Outputs ?? {})),
    );
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/ExportsOutput/);
  });
});
