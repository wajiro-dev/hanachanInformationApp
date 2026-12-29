import { describe, expect, it } from 'vitest';
import { createLocalModelGateway } from '../../src/chatbot/local-gateway.js';
import {
  ModelError,
  modelGatewayDefinition,
  type ModelChunk,
  type ModelInput,
} from '../../src/chatbot/model-gateway.js';

const input: ModelInput = {
  system: [
    '規則: 根拠だけで答える',
    '[N1] 2026-12-19 | メディア | 番組出演 | https://example.test/a',
    '[N2] 2026-12-20 | イベント | ライブ | https://example.test/b',
  ].join('\n'),
  messages: [{ role: 'user', text: '予定は?' }],
  maxOutputTokens: 700,
};

async function collect(iterable: AsyncIterable<ModelChunk>): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

describe('local ModelGateway', () => {
  it('returns several text chunks followed by exactly one end', async () => {
    const chunks = await collect(
      createLocalModelGateway().stream(input, new AbortController().signal),
    );
    const texts = chunks.filter((c) => c.kind === 'text');
    expect(texts.length).toBeGreaterThanOrEqual(2);
    expect(chunks.filter((c) => c.kind === 'end')).toHaveLength(1);
    const last = chunks[chunks.length - 1];
    expect(last).toMatchObject({ kind: 'end', stop: 'complete' });
  });

  it('cites a grounding id found in the system prompt', async () => {
    const chunks = await collect(
      createLocalModelGateway().stream(input, new AbortController().signal),
    );
    const full = chunks.map((c) => (c.kind === 'text' ? c.text : '')).join('');
    expect(full).toContain('[N1]');
  });

  it('answers without citations when no grounding lines exist', async () => {
    const chunks = await collect(
      createLocalModelGateway().stream(
        { ...input, system: '規則のみ' },
        new AbortController().signal,
      ),
    );
    const full = chunks.map((c) => (c.kind === 'text' ? c.text : '')).join('');
    expect(full).not.toMatch(/\[N\d+\]/);
    expect(chunks[chunks.length - 1]?.kind).toBe('end');
  });

  it('stops without an end chunk when the signal is aborted mid-stream', async () => {
    const controller = new AbortController();
    const chunks: ModelChunk[] = [];
    for await (const chunk of createLocalModelGateway().stream(input, controller.signal)) {
      chunks.push(chunk);
      controller.abort();
    }
    expect(chunks).toHaveLength(1);
    expect(chunks.some((c) => c.kind === 'end')).toBe(false);
  });

  it('yields nothing when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await collect(createLocalModelGateway().stream(input, controller.signal))).toEqual([]);
  });
});

describe('modelGatewayDefinition', () => {
  it('has a name and builds a gateway for aws mode', () => {
    expect(modelGatewayDefinition.name).toBe('model-gateway');
    const gateway = modelGatewayDefinition.createAws(
      {} as never,
      {
        region: 'ap-northeast-1',
        secretsPrefix: '/hanachan/dev/',
      } as never,
    );
    expect(typeof gateway.stream).toBe('function');
  });

  it('ModelError carries its kind', () => {
    const error = new ModelError('throttled');
    expect(error.kind).toBe('throttled');
    expect(error).toBeInstanceOf(Error);
  });
});
