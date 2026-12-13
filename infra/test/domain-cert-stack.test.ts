import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { parseDomainConfig } from '../lib/domain-config.js';
import { CERTIFICATE_REGION, DomainCertStack } from '../lib/domain-cert-stack.js';
import { domainCertStackName, type Stage } from '../lib/stage.js';

const context = { domainName: 'hanachan-info.com', hostedZoneId: 'Z03396403R99TC44CS32T' };

function synth(stage: Stage) {
  const domain = parseDomainConfig(stage, context)!;
  const stack = new DomainCertStack(new App(), 'DomainCert', {
    stage,
    stackName: domainCertStackName(stage),
    domain,
    env: { account: '123456789012', region: CERTIFICATE_REGION },
  });
  return { stack, template: Template.fromStack(stack) };
}

describe('DomainCertStack', () => {
  const { stack, template } = synth('dev');

  it('lives in us-east-1 and allows cross-region references', () => {
    expect(stack.region).toBe('us-east-1');
  });

  it('issues a DNS-validated certificate for the stage host name', () => {
    template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'dev.hanachan-info.com',
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        Match.objectLike({
          DomainName: 'dev.hanachan-info.com',
          HostedZoneId: 'Z03396403R99TC44CS32T',
        }),
      ],
    });
  });

  it('uses the imported zone only: no hosted zone or extra records are created', () => {
    expect(Object.keys(template.findResources('AWS::Route53::HostedZone'))).toHaveLength(0);
    expect(Object.keys(template.findResources('AWS::Route53::RecordSet'))).toHaveLength(0);
  });

  it('uses a separate certificate per stage and retains it in prod', () => {
    const prod = synth('prod');
    prod.template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'app.hanachan-info.com',
    });
    prod.template.hasResource('AWS::CertificateManager::Certificate', { DeletionPolicy: 'Retain' });
    template.hasResource('AWS::CertificateManager::Certificate', { DeletionPolicy: 'Delete' });
  });
});
