import { describe, expect, it } from 'vitest';
import type { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { ConverseStreamCommand, ConverseStreamOutput } from '@aws-sdk/client-bedrock-runtime';
import { createBedrockModelGateway } from '../../src/chatbot/bedrock-gateway.js';
import { ModelError, type ModelChunk, type ModelInput } from '../../src/chatbot/model-gateway.js';
import type { SsmLike } from '../../src/services/secrets.js';

const PREFIX = '/hanachan/dev/';
const RUNTIME = JSON.stringify({
  modelId: 'jp.anthropic.model',
  guardrailId: 'gr-123',
  guardrailVersion: '1',
});

function fakeSsm(value: string | undefined | Error): SsmLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async send(command: GetParameterCommand) {
      calls.push(command.input.Name ?? '');
      if (value instanceof Error) throw value;
      return { Parameter: value === undefined ? undefined : { Value: value } };
    },
  };
}

type Behavior = {
  events?: ConverseStreamOutput[];
  failOnSend?: Error;
  failInStream?: Error;
};

function fakeBedrock(behavior: Behavior) {
  const commands: ConverseStreamCommand[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  return {
    commands,
    signals,
    async send(command: ConverseStreamCommand, options?: { abortSignal?: AbortSignal }) {
      commands.push(command);
      signals.push(options?.abortSignal);
      if (behavior.failOnSend !== undefined) throw behavior.failOnSend;
      async function* gen(): AsyncGenerator<ConverseStreamOutput> {
        for (const event of behavior.events ?? []) yield event;
        if (behavior.failInStream !== undefined) throw behavior.failInStream;
      }
      return { stream: gen() };
    },
  };
}

const textEvent = (text: string): ConverseStreamOutput => ({
  contentBlockDelta: { delta: { text }, contentBlockIndex: 0 },
});
const stopEvent = (stopReason: string): ConverseStreamOutput =>
  ({ messageStop: { stopReason } }) as ConverseStreamOutput;
const metaEvent = (inputTokens: number, outputTokens: number): ConverseStreamOutput =>
  ({
    metadata: {
      usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
      metrics: { latencyMs: 1 },
    },
  }) as ConverseStreamOutput;

const input: ModelInput = {
  system: 'SYSTEM RULES',
  messages: [
    { role: 'user', text: '前の質問' },
    { role: 'assistant', text: '前の回答' },
    { role: 'user', text: '今の質問' },
  ],
  maxOutputTokens: 321,
};

async function collect(iterable: AsyncIterable<ModelChunk>): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

function errorNamed(name: string, message = 'SECRET QUESTION TEXT'): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function setup(behavior: Behavior, ssm = fakeSsm(RUNTIME)) {
  const bedrock = fakeBedrock(behavior);
  const gateway = createBedrockModelGateway(bedrock, ssm, PREFIX);
  return { bedrock, ssm, gateway };
}

describe('Bedrock ModelGateway request', () => {
  it('passes guardrail config (sync), guardContent for user turns, maxTokens, and no toolConfig', async () => {
    const { bedrock, ssm, gateway } = setup({
      events: [textEvent('こん'), textEvent('にちは'), stopEvent('end_turn'), metaEvent(10, 5)],
    });
    await collect(gateway.stream(input, new AbortController().signal));

    expect(ssm.calls).toEqual([`${PREFIX}chat/runtime`]);
    const request = bedrock.commands[0]?.input;
    expect(request?.modelId).toBe('jp.anthropic.model');
    expect(request?.guardrailConfig).toEqual({
      guardrailIdentifier: 'gr-123',
      guardrailVersion: '1',
      streamProcessingMode: 'sync',
    });
    expect(request?.inferenceConfig?.maxTokens).toBe(321);
    expect(request?.toolConfig).toBeUndefined();
    expect(request?.system).toEqual([{ text: 'SYSTEM RULES' }]);
    expect(request?.messages).toEqual([
      {
        role: 'user',
        content: [{ guardContent: { text: { text: '前の質問', qualifiers: ['guard_content'] } } }],
      },
      { role: 'assistant', content: [{ text: '前の回答' }] },
      {
        role: 'user',
        content: [{ guardContent: { text: { text: '今の質問', qualifiers: ['guard_content'] } } }],
      },
    ]);
  });

  it('passes the abort signal to the SDK call', async () => {
    const { bedrock, gateway } = setup({ events: [stopEvent('end_turn')] });
    const controller = new AbortController();
    await collect(gateway.stream(input, controller.signal));
    expect(bedrock.signals[0]).toBe(controller.signal);
  });
});

describe('Bedrock ModelGateway response', () => {
  it('returns text chunks then one end with usage', async () => {
    const { gateway } = setup({
      events: [textEvent('こん'), textEvent('にちは'), stopEvent('end_turn'), metaEvent(10, 5)],
    });
    const chunks = await collect(gateway.stream(input, new AbortController().signal));
    expect(chunks).toEqual([
      { kind: 'text', text: 'こん' },
      { kind: 'text', text: 'にちは' },
      { kind: 'end', stop: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
    ]);
  });

  it('maps max_tokens', async () => {
    const { gateway } = setup({ events: [textEvent('a'), stopEvent('max_tokens')] });
    const chunks = await collect(gateway.stream(input, new AbortController().signal));
    expect(chunks.at(-1)).toEqual({ kind: 'end', stop: 'max_tokens', usage: undefined });
  });

  it('ends with blocked and does not emit the intervention text', async () => {
    const { gateway } = setup({
      events: [textEvent('途中'), textEvent('BLOCKED-MARKER'), stopEvent('guardrail_intervened')],
    });
    const chunks = await collect(gateway.stream(input, new AbortController().signal));
    expect(JSON.stringify(chunks)).not.toContain('BLOCKED-MARKER');
    expect(chunks.filter((c) => c.kind === 'end')).toEqual([
      { kind: 'end', stop: 'blocked', usage: undefined },
    ]);
    expect(chunks.at(-1)?.kind).toBe('end');
  });

  it('treats other stop reasons as failed', async () => {
    const { gateway } = setup({ events: [stopEvent('content_filtered')] });
    await expect(
      collect(gateway.stream(input, new AbortController().signal)),
    ).rejects.toMatchObject({
      kind: 'failed',
    });
  });

  it('stops without end when aborted', async () => {
    const controller = new AbortController();
    const { gateway } = setup({
      events: [textEvent('a'), textEvent('b'), stopEvent('end_turn')],
    });
    const chunks: ModelChunk[] = [];
    for await (const chunk of gateway.stream(input, controller.signal)) {
      chunks.push(chunk);
      controller.abort();
    }
    expect(chunks.some((c) => c.kind === 'end')).toBe(false);
  });
});

describe('Bedrock ModelGateway failures', () => {
  const cases: [string, string][] = [
    ['ThrottlingException', 'throttled'],
    ['TimeoutError', 'timeout'],
    ['ModelTimeoutException', 'timeout'],
    ['ModelNotReadyException', 'unavailable'],
    ['ServiceUnavailableException', 'unavailable'],
    ['AccessDeniedException', 'unavailable'],
    ['ValidationException', 'failed'],
    ['InternalServerException', 'failed'],
    ['SomethingElse', 'failed'],
  ];

  for (const [name, kind] of cases) {
    it(`classifies ${name} (on send) as ${kind} without leaking the message`, async () => {
      const { gateway } = setup({ failOnSend: errorNamed(name) });
      const error = await collect(gateway.stream(input, new AbortController().signal)).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ModelError);
      expect((error as ModelError).kind).toBe(kind);
      expect((error as ModelError).message).toBe(kind);
      expect((error as ModelError).cause).toBeUndefined();
    });
  }

  it('classifies a failure raised in the stream', async () => {
    const { gateway } = setup({
      events: [textEvent('a')],
      failInStream: errorNamed('ThrottlingException'),
    });
    await expect(
      collect(gateway.stream(input, new AbortController().signal)),
    ).rejects.toMatchObject({
      kind: 'throttled',
    });
  });

  it('classifies a timeout error code', async () => {
    const error = Object.assign(new Error('x'), { code: 'ETIMEDOUT' });
    const { gateway } = setup({ failOnSend: error });
    await expect(
      collect(gateway.stream(input, new AbortController().signal)),
    ).rejects.toMatchObject({
      kind: 'timeout',
    });
  });
});

describe('Bedrock ModelGateway runtime params', () => {
  const bad: [string, string | undefined | Error][] = [
    ['missing', undefined],
    ['unreadable', new Error('ssm down')],
    ['not JSON', '{oops'],
    ['not an object', '[]'],
    ['missing field', JSON.stringify({ modelId: 'm', guardrailId: 'g' })],
    ['empty field', JSON.stringify({ modelId: '', guardrailId: 'g', guardrailVersion: '1' })],
    ['non-string field', JSON.stringify({ modelId: 'm', guardrailId: 'g', guardrailVersion: 1 })],
  ];

  for (const [label, value] of bad) {
    it(`is unavailable when the parameter is ${label}, and Bedrock is not called`, async () => {
      const { bedrock, gateway } = setup({ events: [stopEvent('end_turn')] }, fakeSsm(value));
      await expect(
        collect(gateway.stream(input, new AbortController().signal)),
      ).rejects.toMatchObject({ kind: 'unavailable' });
      expect(bedrock.commands).toHaveLength(0);
    });
  }

  it('caches valid parameters in process', async () => {
    const { ssm, gateway } = setup({ events: [stopEvent('end_turn')] });
    await collect(gateway.stream(input, new AbortController().signal));
    await collect(gateway.stream(input, new AbortController().signal));
    expect(ssm.calls).toHaveLength(1);
  });

  it('retries reading after a failure', async () => {
    let fail = true;
    const calls: string[] = [];
    const ssm: SsmLike = {
      async send(command: GetParameterCommand) {
        calls.push(command.input.Name ?? '');
        if (fail) throw new Error('down');
        return { Parameter: { Value: RUNTIME } };
      },
    };
    const gateway = createBedrockModelGateway(
      fakeBedrock({ events: [stopEvent('end_turn')] }),
      ssm,
      PREFIX,
    );
    await expect(
      collect(gateway.stream(input, new AbortController().signal)),
    ).rejects.toMatchObject({
      kind: 'unavailable',
    });
    fail = false;
    const chunks = await collect(gateway.stream(input, new AbortController().signal));
    expect(chunks.at(-1)?.kind).toBe('end');
    expect(calls).toHaveLength(2);
  });
});
