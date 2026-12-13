import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { parseDomainConfig } from '../lib/domain-config.js';
import { CERTIFICATE_REGION, DomainCertStack } from '../lib/domain-cert-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { domainCertStackName, stackName } from '../lib/stage.js';

const ACCOUNT = '123456789012';

function withDomain() {
  const app = new App();
  const domain = parseDomainConfig('dev', {
    domainName: 'hanachan-info.com',
    hostedZoneId: 'Z03396403R99TC44CS32T',
  })!;
  const cert = new DomainCertStack(app, 'DomainCert', {
    stage: 'dev',
    stackName: domainCertStackName('dev'),
    domain,
    env: { account: ACCOUNT, region: CERTIFICATE_REGION },
  });
  const foundation = new FoundationStack(app, 'Foundation', {
    stage: 'dev',
    stackName: stackName('dev'),
    env: { account: ACCOUNT, region: 'ap-northeast-1' },
    customDomain: { hostName: domain.hostName, certificate: cert.certificate },
  });
  return Template.fromStack(foundation);
}

const without = Template.fromStack(
  new FoundationStack(new App(), 'Foundation', { stage: 'dev', stackName: stackName('dev') }),
);

describe('FoundationStack with a custom domain', () => {
  const template = withDomain();

  it('adds the alias, a certificate and a modern TLS policy to the distribution', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['dev.hanachan-info.com'],
        ViewerCertificate: Match.objectLike({
          AcmCertificateArn: Match.anyValue(),
          MinimumProtocolVersion: 'TLSv1.2_2021',
          SslSupportMethod: 'sni-only',
        }),
      }),
    });
  });

  it('associates the redirect function with viewer requests', () => {
    template.hasResourceProperties('AWS::CloudFront::Function', {
      Name: 'hanachan-dev-redirect-to-domain',
      FunctionCode: Match.stringLikeRegexp('dev\\.hanachan-info\\.com'),
    });
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
        }),
      }),
    });
  });

  it('does not enable access logging', () => {
    const [distribution] = Object.values(template.findResources('AWS::CloudFront::Distribution'));
    expect(JSON.stringify(distribution)).not.toContain('"Logging"');
  });
});

describe('FoundationStack without a custom domain', () => {
  it('has no alias, certificate or function', () => {
    expect(Object.keys(without.findResources('AWS::CloudFront::Function'))).toHaveLength(0);
    const json = JSON.stringify(without.toJSON());
    expect(json).not.toContain('Aliases');
    expect(json).not.toContain('AcmCertificateArn');
    expect(json).not.toContain('FunctionAssociations');
    expect(json).not.toContain('ViewerCertificate');
  });
});
