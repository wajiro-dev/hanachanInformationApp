import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { ComposedMail } from './mail.js';

export type MailErrorKind = 'transient' | 'permanent' | 'throttled' | 'account';

export type MailResult =
  | { readonly ok: true; readonly messageId: string }
  | { readonly ok: false; readonly kind: MailErrorKind };

export interface Mailer {
  send(input: {
    readonly to: string;
    readonly userId: string;
    readonly mail: ComposedMail;
  }): Promise<MailResult>;
}

export interface SesLike {
  send(command: SendEmailCommand): Promise<{ MessageId?: string | undefined }>;
}

export interface SesMailerOptions {
  readonly client: SesLike;
  readonly fromAddress: string;
  readonly configurationSet: string;
}

const PERMANENT = new Set([
  'MessageRejected',
  'BadRequestException',
  'MailFromDomainNotVerifiedException',
]);
const THROTTLED = new Set([
  'TooManyRequestsException',
  'LimitExceededException',
  'ThrottlingException',
]);
const ACCOUNT = new Set(['AccountSuspendedException', 'SendingPausedException']);

export function classifyMailError(error: unknown): MailErrorKind {
  const name = error instanceof Error ? error.name : '';
  if (PERMANENT.has(name)) return 'permanent';
  if (THROTTLED.has(name)) return 'throttled';
  if (ACCOUNT.has(name)) return 'account';
  return 'transient';
}

export function createSesClient(region: string): SesLike {
  return new SESv2Client({ region });
}

export function createSesMailer({
  client,
  fromAddress,
  configurationSet,
}: SesMailerOptions): Mailer {
  return {
    async send({ to, userId, mail }) {
      try {
        const response = await client.send(
          new SendEmailCommand({
            FromEmailAddress: fromAddress,
            Destination: { ToAddresses: [to] },
            ConfigurationSetName: configurationSet,
            EmailTags: [{ Name: 'userId', Value: userId }],
            Content: {
              Simple: {
                Subject: { Data: mail.subject, Charset: 'UTF-8' },
                Body: {
                  Text: { Data: mail.text, Charset: 'UTF-8' },
                  Html: { Data: mail.html, Charset: 'UTF-8' },
                },
                Headers: [{ Name: 'List-Unsubscribe', Value: `<${mail.unsubscribeUrl}>` }],
              },
            },
          }),
        );
        return { ok: true, messageId: response.MessageId ?? '' };
      } catch (error) {
        return { ok: false, kind: classifyMailError(error) };
      }
    },
  };
}
