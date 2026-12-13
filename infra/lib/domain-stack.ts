import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import type * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as ses from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';
import type { DomainConfig } from './domain-config.js';
import type { Stage } from './stage.js';

const DNS_TTL = Duration.minutes(5);
const DMARC_POLICY = 'v=DMARC1; p=quarantine; pct=100; adkim=r; aspf=r';

export interface DomainStackProps extends StackProps {
  readonly stage: Stage;
  readonly domain: DomainConfig;
  readonly distribution: cloudfront.IDistribution;
}

/**
 * Web のホスト名の DNS と、メール送信ドメインの認証(DKIM、MAIL FROM、DMARC)を作る。
 * 既存のホストゾーンはインポートのみで、作るレコードはすべてホスト名の配下に限る。IAM ロールは作らない。
 */
export class DomainStack extends Stack {
  readonly identity: ses.EmailIdentity;

  constructor(scope: Construct, id: string, props: DomainStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { domain, distribution } = props;

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: domain.hostedZoneId,
      zoneName: domain.zoneName,
    });

    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, 'WebA', { zone, recordName: domain.hostName, target });
    new route53.AaaaRecord(this, 'WebAaaa', { zone, recordName: domain.hostName, target });

    this.identity = new ses.EmailIdentity(this, 'Identity', {
      identity: ses.Identity.domain(domain.hostName),
      dkimSigning: true,
      mailFromDomain: domain.mailFromDomain,
      feedbackForwarding: false,
    });

    this.identity.dkimRecords.forEach((record, index) => {
      new route53.CnameRecord(this, `Dkim${index + 1}`, {
        zone,
        // 末尾のドットで、ゾーン名が二重に付かない完全修飾名として扱わせる
        recordName: `${record.name}.`,
        domainName: record.value,
        ttl: DNS_TTL,
      });
    });

    new route53.MxRecord(this, 'MailFromMx', {
      zone,
      recordName: domain.mailFromDomain,
      values: [{ priority: 10, hostName: `feedback-smtp.${this.region}.amazonses.com` }],
      ttl: DNS_TTL,
    });
    new route53.TxtRecord(this, 'MailFromSpf', {
      zone,
      recordName: domain.mailFromDomain,
      values: ['v=spf1 include:amazonses.com ~all'],
      ttl: DNS_TTL,
    });

    const reporting =
      domain.dmarcReportEmail === undefined ? '' : `; rua=mailto:${domain.dmarcReportEmail}`;
    new route53.TxtRecord(this, 'Dmarc', {
      zone,
      recordName: `_dmarc.${domain.hostName}`,
      values: [`${DMARC_POLICY}${reporting}`],
      ttl: DNS_TTL,
    });

    new CfnOutput(this, 'HostName', { value: domain.hostName });
    new CfnOutput(this, 'SenderAddress', { value: domain.senderAddress });
    new CfnOutput(this, 'MailFromDomain', { value: domain.mailFromDomain });
  }
}
