import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { AutoFetchMode } from '../types.js';

export interface SsmLike {
  send(
    command: GetParameterCommand,
  ): Promise<{ Parameter?: { Value?: string | undefined } | undefined }>;
}

export interface FlagReaders {
  readonly readAutoFetchMode: () => Promise<AutoFetchMode>;
  readonly readContact: () => Promise<string | undefined>;
}

/**
 * 運営者設定(SSM パラメータ)の読み取り。実行のたびに読み、キャッシュしない。
 * 読めない場合はすべて安全側(無効・連絡先なし)に倒す。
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

  return {
    async readAutoFetchMode() {
      return (await readParameter('feed/auto-fetch-enabled')) === 'true' ? 'enabled' : 'disabled';
    },
    async readContact() {
      const value = await readParameter('feed/contact');
      return value === undefined || value.trim() === '' ? undefined : value;
    },
  };
}
