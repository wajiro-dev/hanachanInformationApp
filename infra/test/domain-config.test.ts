import { describe, expect, it } from 'vitest';
import { parseDomainConfig } from '../lib/domain-config.js';
import { domainCertStackName, domainStackName } from '../lib/stage.js';

const valid = { domainName: 'hanachan-info.com', hostedZoneId: 'Z03396403R99TC44CS32T' };

describe('parseDomainConfig', () => {
  it('returns undefined when nothing is specified', () => {
    expect(parseDomainConfig('dev', {})).toBeUndefined();
    expect(parseDomainConfig('prod', { domainName: '  ', hostedZoneId: '' })).toBeUndefined();
    expect(parseDomainConfig('dev', { domainSender: 'false' })).toBeUndefined();
  });

  it('derives host, mail-from and sender per stage', () => {
    const prod = parseDomainConfig('prod', valid)!;
    const dev = parseDomainConfig('dev', valid)!;
    expect(prod).toMatchObject({
      zoneName: 'hanachan-info.com',
      hostName: 'app.hanachan-info.com',
      mailFromDomain: 'mail.app.hanachan-info.com',
      senderAddress: 'noreply@app.hanachan-info.com',
      useDomainSender: false,
      dmarcReportEmail: undefined,
    });
    expect(dev.hostName).toBe('dev.hanachan-info.com');
    expect(dev.senderAddress).toBe('noreply@dev.hanachan-info.com');
    expect(dev.hostName).not.toBe(prod.hostName);
  });

  it('normalizes case and whitespace', () => {
    expect(
      parseDomainConfig('dev', { ...valid, domainName: ' Hanachan-Info.COM ' })?.zoneName,
    ).toBe('hanachan-info.com');
  });

  it('reads the sender switch and report address', () => {
    const config = parseDomainConfig('dev', {
      ...valid,
      domainSender: 'true',
      dmarcReportEmail: 'dmarc@hanachan-info.com',
    })!;
    expect(config.useDomainSender).toBe(true);
    expect(config.dmarcReportEmail).toBe('dmarc@hanachan-info.com');
    expect(parseDomainConfig('dev', { ...valid, domainSender: true })?.useDomainSender).toBe(true);
  });

  it('names the missing item when only one of the pair is given', () => {
    expect(() => parseDomainConfig('dev', { domainName: 'example.com' })).toThrow('hostedZoneId');
    expect(() => parseDomainConfig('dev', { hostedZoneId: 'Z0123456789ABC' })).toThrow(
      'domainName',
    );
  });

  it.each([
    'example',
    'exa mple.com',
    '-a.com',
    'a..com',
    'example.com.',
    'ex_ample.com',
    'https://example.com',
  ])('rejects invalid domain name %j', (domainName) => {
    expect(() => parseDomainConfig('dev', { ...valid, domainName })).toThrow('domainName');
  });

  it('rejects invalid zone ids, report addresses and flags', () => {
    expect(() => parseDomainConfig('dev', { ...valid, hostedZoneId: '/hostedzone/Z1' })).toThrow(
      'hostedZoneId',
    );
    expect(() => parseDomainConfig('dev', { ...valid, dmarcReportEmail: 'nope' })).toThrow(
      'dmarcReportEmail',
    );
    expect(() => parseDomainConfig('dev', { ...valid, domainSender: 'maybe' })).toThrow(
      'domainSender',
    );
  });

  it('refuses the sender switch without a domain', () => {
    expect(() => parseDomainConfig('dev', { domainSender: 'true' })).toThrow('domainSender');
    expect(() => parseDomainConfig('dev', { dmarcReportEmail: 'a@b.com' })).toThrow(
      'dmarcReportEmail',
    );
  });
});

describe('stack names', () => {
  it('derives per-stage names', () => {
    expect(domainCertStackName('dev')).toBe('HanachanDomainCert-dev');
    expect(domainStackName('prod')).toBe('HanachanDomain-prod');
  });
});
