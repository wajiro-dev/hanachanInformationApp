import type { Stage } from './stage.js';

export interface DomainConfig {
  /** ホストゾーンのドメイン名(例: example.com)。 */
  readonly zoneName: string;
  readonly hostedZoneId: string;
  /** Web のホスト名。prod は app.<zoneName>、dev は dev.<zoneName>。 */
  readonly hostName: string;
  /** カスタム MAIL FROM のドメイン(mail.<hostName>)。 */
  readonly mailFromDomain: string;
  /** noreply@<hostName>。 */
  readonly senderAddress: string;
  /** 送信元を独自ドメインに切り替えるか(domainSender=true)。 */
  readonly useDomainSender: boolean;
  readonly dmarcReportEmail: string | undefined;
}

export interface DomainContext {
  readonly domainName?: unknown;
  readonly hostedZoneId?: unknown;
  readonly domainSender?: unknown;
  readonly dmarcReportEmail?: unknown;
}

const HOST_LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN_PATTERN = new RegExp(`^${HOST_LABEL}(\\.${HOST_LABEL})+$`);
const ZONE_ID_PATTERN = /^Z[A-Z0-9]{5,31}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_LABEL_BY_STAGE: Readonly<Record<Stage, string>> = { prod: 'app', dev: 'dev' };
const MAX_DOMAIN_LENGTH = 253 - 'mail.app.'.length;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

function parseFlag(value: unknown): boolean {
  if (value === true) return true;
  if (value === undefined || value === false) return false;
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'true') return true;
  if (normalized === '' || normalized === 'false') return false;
  throw new Error('Context "domainSender" must be true or false');
}

/**
 * CDK コンテキストから独自ドメインの設定を検証して導出する。
 * domainName と hostedZoneId のどちらも無ければ undefined(従来の動作)。
 * 不備があるときは、不正な項目の名前を含む Error を投げる。
 */
export function parseDomainConfig(stage: Stage, context: DomainContext): DomainConfig | undefined {
  const zoneName = text(context.domainName)?.toLowerCase();
  const hostedZoneId = text(context.hostedZoneId);
  const useDomainSender = parseFlag(context.domainSender);
  const reportEmail = text(context.dmarcReportEmail);

  if (zoneName === undefined && hostedZoneId === undefined) {
    if (useDomainSender) {
      throw new Error(
        'Context "domainSender" requires "domainName" and "hostedZoneId" (the sender domain is derived from them)',
      );
    }
    if (reportEmail !== undefined) {
      throw new Error('Context "dmarcReportEmail" requires "domainName" and "hostedZoneId"');
    }
    return undefined;
  }
  if (zoneName === undefined)
    throw new Error('Context "domainName" is required with "hostedZoneId"');
  if (hostedZoneId === undefined)
    throw new Error('Context "hostedZoneId" is required with "domainName"');
  if (!DOMAIN_PATTERN.test(zoneName) || zoneName.length > MAX_DOMAIN_LENGTH) {
    throw new Error(`Context "domainName" is not a valid domain name: ${zoneName}`);
  }
  if (!ZONE_ID_PATTERN.test(hostedZoneId)) {
    throw new Error(
      'Context "hostedZoneId" must be a Route 53 hosted zone ID (e.g. Z0123456789ABC)',
    );
  }
  if (reportEmail !== undefined && !EMAIL_PATTERN.test(reportEmail)) {
    throw new Error('Context "dmarcReportEmail" must be an email address');
  }

  const hostName = `${HOST_LABEL_BY_STAGE[stage]}.${zoneName}`;
  return {
    zoneName,
    hostedZoneId,
    hostName,
    mailFromDomain: `mail.${hostName}`,
    senderAddress: `noreply@${hostName}`,
    useDomainSender,
    dmarcReportEmail: reportEmail,
  };
}
