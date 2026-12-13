import { Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';
import type { DomainConfig } from './domain-config.js';
import { removalPolicy, type Stage } from './stage.js';

/** CloudFront で使う証明書は us-east-1 にしか作れない。 */
export const CERTIFICATE_REGION = 'us-east-1';

export interface DomainCertStackProps extends StackProps {
  readonly stage: Stage;
  readonly domain: DomainConfig;
}

export class DomainCertStack extends Stack {
  readonly certificate: acm.Certificate;

  constructor(scope: Construct, id: string, props: DomainCertStackProps) {
    super(scope, id, {
      terminationProtection: props.stage === 'prod',
      crossRegionReferences: true,
      ...props,
    });
    const { stage, domain } = props;

    // 既存のホストゾーンはインポートのみ。ゾーンもその既存レコードも変更しない
    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: domain.hostedZoneId,
      zoneName: domain.zoneName,
    });

    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: domain.hostName,
      validation: acm.CertificateValidation.fromDns(zone),
    });
    this.certificate.applyRemovalPolicy(removalPolicy(stage));
  }
}
