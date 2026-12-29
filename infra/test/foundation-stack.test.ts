import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { FoundationStack } from '../lib/foundation-stack.js';
import { stackName, type Stage } from '../lib/stage.js';

function synth(stage: Stage): Template {
  const app = new App();
  return Template.fromStack(
    new FoundationStack(app, 'Test', { stage, stackName: stackName(stage) }),
  );
}

const dev = synth('dev');
const prod = synth('prod');

describe('function, logs and permissions', () => {
  it('defines a container image function with the expected settings', () => {
    dev.hasResourceProperties('AWS::Lambda::Function', {
      PackageType: 'Image',
      Architectures: ['x86_64'],
      MemorySize: 512,
      Timeout: 30,
      FunctionName: 'hanachan-dev-app',
      Environment: {
        Variables: {
          APP_STAGE: 'dev',
          CONNECTION_MODE: 'aws',
          SECRETS_PARAMETER_PREFIX: '/hanachan/dev/',
          PORT: '8080',
          AWS_LWA_READINESS_CHECK_PATH: '/healthz',
          FEED_TABLE_NAME: 'hanachan-dev-feed',
          NOTIFICATION_TABLE_NAME: 'hanachan-dev-notification',
          CHAT_TABLE_NAME: 'hanachan-dev-chat',
          AWS_LWA_INVOKE_MODE: 'response_stream',
        },
      },
    });
  });

  it('exposes the execution role and sets the feed table name for each stage', () => {
    const stack = new FoundationStack(new App(), 'Test', { stage: 'prod', stackName: 'x' });
    expect(stack.executionRole.roleArn).toBeDefined();
    synth('prod').hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ FEED_TABLE_NAME: 'hanachan-prod-feed' }) },
    });
  });

  it('sets the notification table name from the naming convention for each stage', () => {
    synth('prod').hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({ NOTIFICATION_TABLE_NAME: 'hanachan-prod-notification' }),
      },
    });
  });

  it('sets the chat table name from the naming convention for each stage', () => {
    synth('prod').hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ CHAT_TABLE_NAME: 'hanachan-prod-chat' }) },
    });
  });

  it('keeps logs for 30 days', () => {
    dev.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });

  it('limits the role to log writes and SSM reads under the stage prefix', () => {
    const policies = dev.findResources('AWS::IAM::Policy');
    const statements = Object.values(policies).flatMap(
      (p) =>
        (p as { Properties: { PolicyDocument: { Statement: Record<string, unknown>[] } } })
          .Properties.PolicyDocument.Statement,
    );
    const actions = statements.flatMap((s) => [s.Action].flat() as string[]).sort();
    expect(actions).toEqual(['logs:CreateLogStream', 'logs:PutLogEvents', 'ssm:GetParameter']);
    expect(actions.some((a) => a === '*' || a.endsWith(':*'))).toBe(false);
    expect(JSON.stringify(statements)).toContain('parameter/hanachan/dev/*');
    expect(JSON.stringify(statements)).not.toContain('"Resource":"*"');
  });

  it('attaches no managed policies to the role', () => {
    const roles = Object.values(dev.findResources('AWS::IAM::Role')) as {
      Properties: Record<string, unknown>;
    }[];
    for (const r of roles) expect(r.Properties.ManagedPolicyArns).toBeUndefined();
  });
});

describe('function URL and CloudFront', () => {
  it('uses AWS_IAM for the function URL', () => {
    dev.hasResourceProperties('AWS::Lambda::Url', {
      AuthType: 'AWS_IAM',
      InvokeMode: 'RESPONSE_STREAM',
    });
  });

  it('connects through OAC', () => {
    dev.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: {
        OriginAccessControlOriginType: 'lambda',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      },
    });
  });

  it('redirects HTTP to HTTPS and disables caching', () => {
    dev.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
          CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
          OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
          AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
        }),
      },
    });
  });

  it('allows CloudFront to invoke both the function URL and the function', () => {
    dev.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunctionUrl',
      Principal: 'cloudfront.amazonaws.com',
    });
    dev.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      Principal: 'cloudfront.amazonaws.com',
      InvokedViaFunctionUrl: true,
    });
  });

  it('outputs the site URL', () => {
    dev.hasOutput('SiteUrl', { Value: Match.anyValue() });
  });
});

describe('cost and stage isolation', () => {
  it('has no always-on billed resources', () => {
    for (const type of [
      'AWS::ElasticLoadBalancingV2::LoadBalancer',
      'AWS::EC2::NatGateway',
      'AWS::EC2::VPC',
    ]) {
      dev.resourceCountIs(type, 0);
    }
    expect(Object.keys(dev.findResources('AWS::Lambda::Alias'))).toHaveLength(0);
    expect(Object.keys(dev.findResources('AWS::Lambda::Version'))).toHaveLength(0);
    expect(JSON.stringify(dev.toJSON())).not.toContain('ProvisionedConcurrencyConfig');
  });

  it('separates names by stage', () => {
    prod.hasResourceProperties('AWS::Lambda::Function', { FunctionName: 'hanachan-prod-app' });
    prod.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/hanachan-prod-app',
    });
    expect(JSON.stringify(prod.toJSON())).not.toContain('hanachan-dev');
  });

  it('destroys dev logs and retains prod logs', () => {
    dev.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Delete' });
    prod.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Retain' });
  });

  it('produces the same template from the same input', () => {
    expect(JSON.stringify(synth('dev').toJSON())).toBe(JSON.stringify(dev.toJSON()));
  });
});
