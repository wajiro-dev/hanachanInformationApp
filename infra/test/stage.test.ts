import { RemovalPolicy } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import {
  authStackName,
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
