import { RemovalPolicy } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import {
  authStackName,
  feedStackName,
  notificationStackName,
  parseStage,
  removalPolicy,
  resourceName,
  secretsPrefix,
  stackName,
} from '../lib/stage.js';

describe('stage rules', () => {
  it('derives different names per stage', () => {
    expect(stackName('dev')).toBe('HanachanFoundation-dev');
    expect(stackName('prod')).toBe('HanachanFoundation-prod');
    expect(resourceName('dev', 'app')).not.toBe(resourceName('prod', 'app'));
    expect(secretsPrefix('dev')).toBe('/hanachan/dev/');
  });

  it('names the auth stack per stage', () => {
    expect(authStackName('dev')).toBe('HanachanAuth-dev');
    expect(authStackName('prod')).toBe('HanachanAuth-prod');
  });

  it('names the notification stack per stage', () => {
    expect(notificationStackName('dev')).toBe('HanachanNotification-dev');
    expect(notificationStackName('prod')).toBe('HanachanNotification-prod');
  });

  it('names the feed stack per stage', () => {
    expect(feedStackName('dev')).toBe('HanachanFeed-dev');
    expect(feedStackName('prod')).toBe('HanachanFeed-prod');
  });

  it('throws when stage is missing or invalid', () => {
    expect(() => parseStage(undefined)).toThrow(/stage/);
    expect(() => parseStage('staging')).toThrow(/stage/);
    expect(parseStage('prod')).toBe('prod');
  });

  it('destroys dev and retains prod', () => {
    expect(removalPolicy('dev')).toBe(RemovalPolicy.DESTROY);
    expect(removalPolicy('prod')).toBe(RemovalPolicy.RETAIN);
  });
});
