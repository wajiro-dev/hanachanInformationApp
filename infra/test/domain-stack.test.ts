import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { parseDomainConfig } from '../lib/domain-config.js';
import { CERTIFICATE_REGION, DomainCertStack } from '../lib/domain-cert-stack.js';
import { DomainStack } from '../lib/domain-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { domainCertStackName, domainStackName, stackName, type Stage } from '../lib/stage.js';

const ACCOUNT = '123456789012';
const REGION = 'ap-northeast-1';
const ZONE_ID = 'Z03396403R99TC44CS32T';

function build(stage: Stage, dmarcReportEmail?: string) {
  const app = new App();
  const domain = parseDomainConfig(stage, {
    domainName: 'hanachan-info.com',
    hostedZoneId: ZONE_ID,
    ...(dmarcReportEmail === undefined ? {} : { dmarcReportEmail }),
  })!;
  const cert = new DomainCertStack(app, 'DomainCert', {
    stage,
    stackName: domainCertStackName(stage),
    domain,
    env: { account: ACCOUNT, region: CERTIFICATE_REGION },
  });
  const foundation = new FoundationStack(app, 'Foundation', {
    stage,
    stackName: stackName(stage),
    env: { account: ACCOUNT, region: REGION },
    customDomain: { hostName: domain.hostName, certificate: cert.certificate },
  });
  const stack = new DomainStack(app, 'Domain', {
    stage,
    stackName: domainStackName(stage),
    env: { account: ACCOUNT, region: REGION },
    domain,
    distribution: foundation.distribution,
  });
  return { stack, template: Template.fromStack(stack) };
}

const { template: dev } = build('dev');
const records = (template: Template) =>
  Object.values(template.findResources('AWS::Route53::RecordSet')).map(
    (r) => (r as { Properties: Record<string, unknown> }).Properties,
  );
const byType = (template: Template, type: string) =>
  records(template).filter((r) => r.Type === type);

describe('web records', () => {
  it('points the host name at CloudFront with A and AAAA aliases', () => {
    for (const type of ['A', 'AAAA'])
      dev.hasResourceProperties('AWS::Route53::RecordSet', {
        Type: type,
        Name: 'dev.hanachan-info.com.',
        HostedZoneId: ZONE_ID,
        AliasTarget: Match.objectLike({ DNSName: Match.anyValue() }),
      });
  });
});

describe('mail domain authentication', () => {
  it('creates a domain identity with DKIM signing and a custom MAIL FROM', () => {
    dev.hasResourceProperties('AWS::SES::EmailIdentity', {
      EmailIdentity: 'dev.hanachan-info.com',
      DkimAttributes: { SigningEnabled: true },
      MailFromAttributes: { MailFromDomain: 'mail.dev.hanachan-info.com' },
    });
  });

  it('publishes three DKIM CNAME records as fully qualified names', () => {
    const cnames = byType(dev, 'CNAME');
    expect(cnames).toHaveLength(3);
    for (const record of cnames) {
      const name = JSON.stringify(record.Name);
      expect(name).toContain('DkimDNSTokenName');
      expect(name).not.toContain('hanachan-info.com.hanachan-info.com');
      expect(name).not.toMatch(/\.hanachan-info\.com\.?"\]\]\}/);
    }
  });

  it('publishes the MAIL FROM MX and SPF records', () => {
    dev.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'MX',
      Name: 'mail.dev.hanachan-info.com.',
      ResourceRecords: ['10 feedback-smtp.ap-northeast-1.amazonses.com'],
    });
    dev.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'TXT',
      Name: 'mail.dev.hanachan-info.com.',
      ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'],
    });
  });

  it('publishes DMARC with quarantine from the start, with rua only when configured', () => {
    dev.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'TXT',
      Name: '_dmarc.dev.hanachan-info.com.',
      ResourceRecords: ['"v=DMARC1; p=quarantine; pct=100; adkim=r; aspf=r"'],
    });
    const withReport = build('dev', 'dmarc@hanachan-info.com').template;
    withReport.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: '_dmarc.dev.hanachan-info.com.',
      ResourceRecords: [
        '"v=DMARC1; p=quarantine; pct=100; adkim=r; aspf=r; rua=mailto:dmarc@hanachan-info.com"',
      ],
    });
  });

  it('outputs the values an operator needs to verify', () => {
    const outputs = dev.toJSON().Outputs as Record<string, { Value: string }>;
    expect(outputs.HostName?.Value).toBe('dev.hanachan-info.com');
    expect(outputs.SenderAddress?.Value).toBe('noreply@dev.hanachan-info.com');
    expect(outputs.MailFromDomain?.Value).toBe('mail.dev.hanachan-info.com');
  });
});

describe('boundaries', () => {
  it('only touches the given zone and only names under the host name', () => {
    for (const record of records(dev)) {
      expect(record.HostedZoneId).toBe(ZONE_ID);
      expect(JSON.stringify(record.Name)).toMatch(/dev\.hanachan-info\.com|DkimDNSTokenName[123]/);
    }
    expect(Object.keys(dev.findResources('AWS::Route53::HostedZone'))).toHaveLength(0);
  });

  it('creates no IAM roles or policies', () => {
    expect(Object.keys(dev.findResources('AWS::IAM::Role'))).toHaveLength(0);
    expect(Object.keys(dev.findResources('AWS::IAM::Policy'))).toHaveLength(0);
  });

  it('keeps stages independent', () => {
    const { template: prod } = build('prod');
    prod.hasResourceProperties('AWS::SES::EmailIdentity', {
      EmailIdentity: 'app.hanachan-info.com',
    });
    expect(expectNoOverlap(JSON.stringify(prod.toJSON()), 'dev.hanachan-info.com')).toBe(true);
  });
});

function expectNoOverlap(json: string, other: string): boolean {
  return !json.includes(other);
}
