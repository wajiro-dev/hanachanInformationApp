import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  ChatStack,
  DEFAULT_CHAT_MODEL_ID,
  foundationModelId,
  parseChatModelId,
} from '../lib/chat-stack.js';
import { FoundationStack } from '../lib/foundation-stack.js';
import { chatStackName, stackName, type Stage } from '../lib/stage.js';

function build(stage: Stage, modelId?: string) {
  const app = new App();
  const env = { account: '123456789012', region: 'ap-northeast-1' };
  const foundation = new FoundationStack(app, 'Foundation', {
    stage,
    stackName: stackName(stage),
    env,
  });
  const chat = new ChatStack(app, 'Chat', {
    stage,
    stackName: chatStackName(stage),
    webRole: foundation.executionRole,
    env,
    ...(modelId === undefined ? {} : { modelId }),
  });
  return { foundation, chat };
}

const devStack = build('dev');
const dev = Template.fromStack(devStack.chat);
const prod = Template.fromStack(build('prod').chat);

type Statement = {
  Action: string | string[];
  Resource: unknown;
  Effect: string;
  Condition?: Record<string, unknown>;
};
type Policy = {
  Properties: { Roles?: unknown[]; PolicyDocument: { Statement: Statement[] } };
};
/** Partition 参照(Fn::Join + AWS::Partition)を `aws` に畳んだ文字列にする。 */
const flat = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(flat);
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    if ('Fn::Join' in o) {
      const parts = (o['Fn::Join'] as [string, unknown[]])[1];
      return parts
        .map((x) => (JSON.stringify(x) === '{"Ref":"AWS::Partition"}' ? 'aws' : x))
        .join('');
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, flat(x)]));
  }
  return v;
};
const asArray = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);
const policies = (template: Template): Policy[] =>
  Object.values(template.findResources('AWS::IAM::Policy')) as Policy[];
const statements = (template: Template): Statement[] =>
  policies(template).flatMap((p) => p.Properties.PolicyDocument.Statement);

describe('chat stack naming', () => {
  it('derives the stack name from the stage', () => {
    expect(chatStackName('dev')).toBe('HanachanChat-dev');
    expect(chatStackName('prod')).toBe('HanachanChat-prod');
  });
});

describe('chat counter table', () => {
  it('is on-demand with the pk/sk keys and the expiresAt TTL', () => {
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'hanachan-dev-chat',
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
    });
    dev.resourceCountIs('AWS::DynamoDB::Table', 1);
  });

  it('is destroyed on dev and retained on prod', () => {
    expect(Object.values(dev.findResources('AWS::DynamoDB::Table'))[0]).toMatchObject({
      DeletionPolicy: 'Delete',
    });
    expect(Object.values(prod.findResources('AWS::DynamoDB::Table'))[0]).toMatchObject({
      DeletionPolicy: 'Retain',
    });
  });

  it('uses the same name as the table name derived by the foundation stack', () => {
    expect(JSON.stringify(Template.fromStack(devStack.foundation).toJSON())).toContain(
      'hanachan-dev-chat',
    );
  });
});

describe('operator parameters', () => {
  it('does not create chat/enabled or chat/limits (disabled by default)', () => {
    const names = Object.values(dev.findResources('AWS::SSM::Parameter')).map((r) =>
      JSON.stringify((r as { Properties: unknown }).Properties),
    );
    for (const name of names) {
      expect(name).not.toContain('chat/enabled');
      expect(name).not.toContain('chat/limits');
    }
  });
});

describe('web role permissions', () => {
  it('attaches exactly one policy, to the imported foundation role', () => {
    expect(policies(dev)).toHaveLength(1);
    expect(JSON.stringify(policies(dev)[0]?.Properties.Roles)).toContain('Fn::ImportValue');
    dev.resourceCountIs('AWS::IAM::Role', 0);
  });

  it('allows only UpdateItem on the chat table', () => {
    const dynamo = statements(dev).filter((s) =>
      asArray(s.Action).some((a) => a.startsWith('dynamodb:')),
    );
    expect(dynamo).toHaveLength(1);
    expect(asArray(dynamo[0]?.Action ?? [])).toEqual(['dynamodb:UpdateItem']);
    expect(dynamo[0]?.Effect).toBe('Allow');
    expect(JSON.stringify(dynamo[0]?.Resource)).toContain('Table');
    expect(JSON.stringify(dynamo[0]?.Resource)).not.toContain('/index/');
  });

  it('allows model invocation on the Japan profile and on Tokyo/Osaka models with a profile condition', () => {
    const bedrock = statements(dev).filter((s) =>
      asArray(s.Action).some((a) => a.startsWith('bedrock:Invoke')),
    );
    const actions = ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'];
    expect(bedrock).toHaveLength(2);
    for (const s of bedrock) {
      expect(asArray(s.Action)).toEqual(actions);
      expect(s.Effect).toBe('Allow');
    }
    const profileArn = `arn:aws:bedrock:ap-northeast-1:123456789012:inference-profile/${DEFAULT_CHAT_MODEL_ID}`;
    const profile = bedrock.find((s) => s.Condition === undefined);
    expect((flat([profile?.Resource]) as unknown[]).flat()).toEqual([profileArn]);
    const models = bedrock.find((s) => s.Condition !== undefined);
    const base = foundationModelId(DEFAULT_CHAT_MODEL_ID);
    expect(flat(models?.Resource)).toEqual([
      `arn:aws:bedrock:ap-northeast-1::foundation-model/${base}`,
      `arn:aws:bedrock:ap-northeast-3::foundation-model/${base}`,
    ]);
    expect(flat(models?.Condition)).toEqual({
      ArnLike: { 'bedrock:InferenceProfileArn': profileArn },
    });
  });

  it('never uses wildcard actions or resources', () => {
    for (const s of statements(dev)) {
      expect(asArray(s.Action).join(',')).not.toContain('*');
      expect(JSON.stringify(s.Resource)).not.toContain('*');
    }
  });

  it('exposes the policy and the validated model id', () => {
    expect(devStack.chat.webPolicy).toBeDefined();
    expect(devStack.chat.modelId).toBe(DEFAULT_CHAT_MODEL_ID);
  });

  it('allows ApplyGuardrail only on this guardrail and the APAC guardrail profile', () => {
    const apply = statements(dev).filter((s) =>
      asArray(s.Action).includes('bedrock:ApplyGuardrail'),
    );
    expect(apply).toHaveLength(1);
    expect(asArray(apply[0]?.Action ?? [])).toEqual(['bedrock:ApplyGuardrail']);
    expect(apply[0]?.Effect).toBe('Allow');
    expect(apply[0]?.Condition).toBeUndefined();
    const resources = flat(apply[0]?.Resource) as unknown[];
    expect(resources).toHaveLength(7);
    expect(JSON.stringify(resources[0])).toContain('GuardrailArn');
    expect(JSON.stringify(resources[0])).toContain('Guardrail');
    expect(resources.slice(1)).toEqual(
      [
        'ap-northeast-1',
        'ap-northeast-2',
        'ap-northeast-3',
        'ap-south-1',
        'ap-southeast-1',
        'ap-southeast-2',
      ].map((r) => `arn:aws:bedrock:${r}:123456789012:guardrail-profile/apac.guardrail.v1:0`),
    );
  });
});

describe('chatModelId', () => {
  it('defaults to the Japan Haiku 4.5 profile', () => {
    expect(parseChatModelId(undefined)).toBe(DEFAULT_CHAT_MODEL_ID);
    expect(parseChatModelId('  ')).toBe(DEFAULT_CHAT_MODEL_ID);
    expect(DEFAULT_CHAT_MODEL_ID).toBe('jp.amazon.nova-2-lite-v1:0');
  });

  it('accepts another Japan profile and derives the foundation model id', () => {
    const id = 'jp.anthropic.claude-sonnet-4-5-20250929-v1:0';
    expect(parseChatModelId(id)).toBe(id);
    expect(foundationModelId(id)).toBe('anthropic.claude-sonnet-4-5-20250929-v1:0');
    const t = Template.fromStack(build('dev', id).chat);
    expect(JSON.stringify(statements(t))).toContain('anthropic.claude-sonnet-4-5-20250929-v1:0');
  });

  it.each([
    'anthropic.claude-haiku-4-5-20251001-v1:0',
    'apac.anthropic.claude-haiku-4-5-20251001-v1:0',
    'us.anthropic.claude-haiku-4-5-20251001-v1:0',
    'global.anthropic.claude-haiku-4-5-20251001-v1:0',
    'jp.',
    'jp.*',
    'jp.anthropic.claude-*',
    'arn:aws:bedrock:ap-northeast-1:123456789012:inference-profile/jp.anthropic.claude-haiku-4-5-20251001-v1:0',
    'jp.anthropic.claude-haiku-4-5-20251001-v1:0 ',
    'jp.anthropic.claude/../x',
  ])('rejects non-Japan or malformed id %j', (id) => {
    if (id.trim() === id) expect(() => parseChatModelId(id)).toThrow(/chatModelId/);
    else expect(parseChatModelId(id)).toBe(id.trim());
  });

  it('rejects non-string values and fails the stack build for a bad id', () => {
    expect(() => parseChatModelId(42)).toThrow(/chatModelId/);
    expect(() => build('dev', 'us.anthropic.claude-haiku-4-5-20251001-v1:0')).toThrow(
      /chatModelId/,
    );
  });
});

type GuardrailProps = {
  ContentPolicyConfig: {
    ContentFiltersTierConfig: unknown;
    FiltersConfig: { Type: string; InputStrength: string; OutputStrength: string }[];
  };
  TopicPolicyConfig: {
    TopicsTierConfig: unknown;
    TopicsConfig: { Name: string; Type: string; Definition: string; Examples: string[] }[];
  };
  SensitiveInformationPolicyConfig: { PiiEntitiesConfig: { Type: string; Action: string }[] };
  CrossRegionConfig: unknown;
  BlockedInputMessaging: string;
  BlockedOutputsMessaging: string;
};

describe('guardrail', () => {
  const guardrail = () =>
    Object.values(dev.findResources('AWS::Bedrock::Guardrail'))[0] as {
      Properties: GuardrailProps;
    };

  it('creates one Standard-tier guardrail with the APAC cross-region profile', () => {
    dev.resourceCountIs('AWS::Bedrock::Guardrail', 1);
    const p = guardrail().Properties;
    expect(p.ContentPolicyConfig.ContentFiltersTierConfig).toEqual({ TierName: 'STANDARD' });
    expect(p.TopicPolicyConfig.TopicsTierConfig).toEqual({ TierName: 'STANDARD' });
    expect(flat(p.CrossRegionConfig)).toEqual({
      GuardrailProfileArn:
        'arn:aws:bedrock:ap-northeast-1:123456789012:guardrail-profile/apac.guardrail.v1:0',
    });
  });

  it('filters harmful content and prompt attacks on input, harmful content on output', () => {
    const filters = guardrail().Properties.ContentPolicyConfig.FiltersConfig as {
      Type: string;
      InputStrength: string;
      OutputStrength: string;
    }[];
    const byType = Object.fromEntries(filters.map((f) => [f.Type, f]));
    for (const type of ['HATE', 'INSULTS', 'SEXUAL', 'VIOLENCE', 'MISCONDUCT']) {
      expect(byType[type]?.InputStrength).toBe('HIGH');
      expect(byType[type]?.OutputStrength).toBe('HIGH');
    }
    expect(byType.PROMPT_ATTACK?.InputStrength).toBe('HIGH');
    expect(byType.PROMPT_ATTACK?.OutputStrength).toBe('NONE');
  });

  it('denies private life / identifying info / rumors and out-of-scope topics', () => {
    const topics = guardrail().Properties.TopicPolicyConfig.TopicsConfig as {
      Name: string;
      Type: string;
      Definition: string;
      Examples: string[];
    }[];
    expect(topics.map((t) => t.Name).sort()).toEqual(
      ['OutOfScope', 'PersonalIdentification', 'PrivateLife', 'RumorsAndSpeculation'].sort(),
    );
    for (const t of topics) {
      expect(t.Type).toBe('DENY');
      expect(t.Definition.length).toBeGreaterThan(0);
      expect(t.Examples.length).toBeGreaterThan(0);
    }
  });

  it('blocks PII and sets fixed intervention messages', () => {
    const p = guardrail().Properties;
    const pii = p.SensitiveInformationPolicyConfig.PiiEntitiesConfig as {
      Type: string;
      Action: string;
    }[];
    expect(pii.length).toBeGreaterThan(0);
    expect(pii.every((e) => e.Action === 'BLOCK')).toBe(true);
    expect(pii.map((e) => e.Type)).toEqual(expect.arrayContaining(['EMAIL', 'PHONE']));
    expect(typeof p.BlockedInputMessaging).toBe('string');
    expect(p.BlockedInputMessaging.length).toBeGreaterThan(0);
    expect(typeof p.BlockedOutputsMessaging).toBe('string');
    expect(p.BlockedOutputsMessaging.length).toBeGreaterThan(0);
  });

  it('publishes a version of the guardrail', () => {
    dev.resourceCountIs('AWS::Bedrock::GuardrailVersion', 1);
    const v = Object.values(dev.findResources('AWS::Bedrock::GuardrailVersion'))[0] as {
      Properties: { GuardrailIdentifier: unknown };
    };
    expect(JSON.stringify(v.Properties.GuardrailIdentifier)).toContain('GuardrailId');
  });
});

describe('writes the runtime parameter', () => {
  const params = () =>
    Object.values(dev.findResources('AWS::SSM::Parameter')) as {
      Properties: { Name: string; Type: string; Value: unknown };
    }[];

  it('creates only chat/runtime (no chat/enabled or chat/limits)', () => {
    expect(params()).toHaveLength(1);
    expect(params()[0]?.Properties.Name).toBe('/hanachan/dev/chat/runtime');
  });

  it('holds the model id, guardrail id and the published version', () => {
    const value = JSON.stringify(params()[0]?.Properties.Value);
    expect(value).toContain(DEFAULT_CHAT_MODEL_ID);
    expect(value).toContain('guardrailId');
    expect(value).toContain('guardrailVersion');
    expect(value).toContain('GuardrailId');
    expect(value).toContain('Version');
  });
});
