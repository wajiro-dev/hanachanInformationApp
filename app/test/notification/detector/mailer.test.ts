import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { describe, expect, it } from 'vitest';
import { classifyMailError, createSesMailer } from '../../../src/notification/detector/mailer.js';

const mail = {
  subject: '【新着】t',
  text: 'text',
  html: '<p>html</p>',
  unsubscribeUrl: 'https://example.com/unsubscribe?token=x',
};

const named = (name: string) => Object.assign(new Error(name), { name });

function mailerWith(send: (command: SendEmailCommand) => Promise<{ MessageId?: string }>) {
  const commands: SendEmailCommand[] = [];
  const mailer = createSesMailer({
    client: {
      send: (command) => {
        commands.push(command);
        return send(command);
      },
    },
    fromAddress: 'noreply@example.com',
    configurationSet: 'config-set',
  });
  return { mailer, commands };
}

describe('SES mailer', () => {
  it('sends to exactly one recipient with the tag, configuration set and header', async () => {
    const { mailer, commands } = mailerWith(() => Promise.resolve({ MessageId: 'm1' }));
    const result = await mailer.send({ to: 'a@example.com', userId: 'u1', mail });
    expect(result).toEqual({ ok: true, messageId: 'm1' });
    const input = commands[0]!.input;
    expect(input.Destination).toEqual({ ToAddresses: ['a@example.com'] });
    expect(input.Destination?.CcAddresses).toBeUndefined();
    expect(input.Destination?.BccAddresses).toBeUndefined();
    expect(input.FromEmailAddress).toBe('noreply@example.com');
    expect(input.ConfigurationSetName).toBe('config-set');
    expect(input.EmailTags).toEqual([{ Name: 'userId', Value: 'u1' }]);
    const headers = input.Content?.Simple?.Headers;
    expect(headers).toEqual([
      { Name: 'List-Unsubscribe', Value: '<https://example.com/unsubscribe?token=x>' },
    ]);
  });

  it.each([
    ['MessageRejected', 'permanent'],
    ['BadRequestException', 'permanent'],
    ['TooManyRequestsException', 'throttled'],
    ['LimitExceededException', 'throttled'],
    ['AccountSuspendedException', 'account'],
    ['SendingPausedException', 'account'],
    ['InternalServerError', 'transient'],
    ['TimeoutError', 'transient'],
  ] as const)('classifies %s as %s', async (name, kind) => {
    expect(classifyMailError(named(name))).toBe(kind);
    const { mailer } = mailerWith(() => Promise.reject(named(name)));
    expect(await mailer.send({ to: 'a@example.com', userId: 'u1', mail })).toEqual({
      ok: false,
      kind,
    });
  });

  it('treats non-error rejections as transient', () => {
    expect(classifyMailError('boom')).toBe('transient');
  });
});
