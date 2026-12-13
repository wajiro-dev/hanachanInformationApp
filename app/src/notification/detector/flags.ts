import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SsmLike } from '../../services/secrets.js';

export interface NotificationSettings {
  readonly enabled: boolean;
  readonly contact: string | undefined;
  readonly unsubscribeSecret: string | undefined;
}

export interface FlagReaders {
  readEnabled(): Promise<boolean>;
  readContact(): Promise<string | undefined>;
  readUnsubscribeSecret(): Promise<string | undefined>;
  readSettings(): Promise<NotificationSettings>;
}

/** 送信に必要な設定(有効、連絡先、署名の秘密)がそろっているときだけ true。 */
export function isSendable(
  settings: NotificationSettings,
): settings is NotificationSettings & { contact: string; unsubscribeSecret: string } {
  return (
    settings.enabled && settings.contact !== undefined && settings.unsubscribeSecret !== undefined
  );
}

/**
 * 運営者設定(SSM パラメータ)の読み取り。実行のたびに読み、キャッシュしない。
 * 読めない場合や空の場合は、安全側(無効・なし)に倒す。
 */
export function createFlagReaders(client: SsmLike, secretsPrefix: string): FlagReaders {
  async function readParameter(name: string): Promise<string | undefined> {
    try {
      const res = await client.send(
        new GetParameterCommand({ Name: `${secretsPrefix}${name}`, WithDecryption: true }),
      );
      return res.Parameter?.Value;
    } catch {
      return undefined;
    }
  }

  const nonEmpty = (value: string | undefined): string | undefined =>
    value === undefined || value.trim() === '' ? undefined : value;

  const readers: FlagReaders = {
    async readEnabled() {
      return (await readParameter('notification/enabled')) === 'true';
    },
    async readContact() {
      return nonEmpty(await readParameter('notification/contact'));
    },
    async readUnsubscribeSecret() {
      return nonEmpty(await readParameter('notification/unsubscribe-secret'));
    },
    async readSettings() {
      const enabled = await readers.readEnabled();
      if (!enabled) return { enabled, contact: undefined, unsubscribeSecret: undefined };
      const [contact, unsubscribeSecret] = await Promise.all([
        readers.readContact(),
        readers.readUnsubscribeSecret(),
      ]);
      return { enabled, contact, unsubscribeSecret };
    },
  };
  return readers;
}
