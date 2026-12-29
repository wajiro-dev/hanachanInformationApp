import { RemovalPolicy } from 'aws-cdk-lib';

export const STAGES = ['dev', 'prod'] as const;
export type Stage = (typeof STAGES)[number];

const PROJECT = 'hanachan';

export function parseStage(value: unknown): Stage {
  if (typeof value === 'string' && (STAGES as readonly string[]).includes(value)) {
    return value as Stage;
  }
  throw new Error(
    `Context "stage" is required and must be one of ${STAGES.join(', ')} (e.g. cdk deploy -c stage=dev)`,
  );
}

export function stackName(stage: Stage): string {
  return `HanachanFoundation-${stage}`;
}

export function authStackName(stage: Stage): string {
  return `HanachanAuth-${stage}`;
}

export function feedStackName(stage: Stage): string {
  return `HanachanFeed-${stage}`;
}

export function notificationStackName(stage: Stage): string {
  return `HanachanNotification-${stage}`;
}

export function chatStackName(stage: Stage): string {
  return `HanachanChat-${stage}`;
}

export function domainCertStackName(stage: Stage): string {
  return `HanachanDomainCert-${stage}`;
}

export function domainStackName(stage: Stage): string {
  return `HanachanDomain-${stage}`;
}

export function resourceName(stage: Stage, name: string): string {
  return `${PROJECT}-${stage}-${name}`;
}

export function secretsPrefix(stage: Stage): string {
  return `/${PROJECT}/${stage}/`;
}

export function removalPolicy(stage: Stage): RemovalPolicy {
  return stage === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}
