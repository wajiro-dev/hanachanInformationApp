import { Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, type Stage } from './stage.js';

/** 既定のモデル。日本(東京・大阪)に閉じるクロスリージョン推論プロファイルの Claude Haiku 4.5。 */
export const DEFAULT_CHAT_MODEL_ID = 'jp.anthropic.claude-haiku-4-5-20251001-v1:0';

/** 日本の推論プロファイルが振り分ける基盤モデルのリージョン(東京・大阪)。 */
export const CHAT_MODEL_REGIONS = ['ap-northeast-1', 'ap-northeast-3'] as const;

// `jp.<プロバイダー>.<モデル名>-v<数字>:<数字>` だけを受け付ける(ワイルドカード・ARN・他圏のプロファイルは不可)。
const JAPAN_PROFILE_PATTERN = /^jp\.[a-z0-9-]+\.[a-z0-9][a-z0-9.-]*-v\d+:\d+$/;

/** CDK コンテキスト `chatModelId` を検証する。未指定は既定値。日本の推論プロファイル以外は失敗する。 */
export function parseChatModelId(value: unknown): string {
  if (value === undefined) return DEFAULT_CHAT_MODEL_ID;
  if (typeof value === 'string') {
    const id = value.trim();
    if (id === '') return DEFAULT_CHAT_MODEL_ID;
    if (JAPAN_PROFILE_PATTERN.test(id)) return id;
  }
  throw new Error(
    `Context "chatModelId" must be a Japan inference profile ID such as ${DEFAULT_CHAT_MODEL_ID} (got ${String(value)})`,
  );
}

/** 推論プロファイル ID(`jp.` 付き)から、東京・大阪の基盤モデル ID(`jp.` なし)を導く。 */
export function foundationModelId(profileId: string): string {
  return profileId.replace(/^jp\./, '');
}

export interface ChatStackProps extends StackProps {
  readonly stage: Stage;
  /** Web アプリの実行ロール(基盤スタック)。チャットに必要な権限だけを付与する。 */
  readonly webRole: iam.IRole;
  /** 日本の推論プロファイル ID(CDK コンテキスト `chatModelId`)。未指定は既定のモデル。 */
  readonly modelId?: string;
}

export class ChatStack extends Stack {
  /** 利用カウンターだけを持つテーブル(会話内容は置かない)。 */
  readonly table: dynamodb.Table;
  /** 検証済みのモデル ID(日本の推論プロファイル)。`chat/runtime` の値に使う。 */
  readonly modelId: string;
  /** Web ロールに付けるポリシー。ガードレールの適用権限は、ガードレール作成側がここへ追加する。 */
  readonly webPolicy: iam.Policy;

  constructor(scope: Construct, id: string, props: ChatStackProps) {
    super(scope, id, { terminationProtection: props.stage === 'prod', ...props });
    const { stage } = props;
    this.modelId = parseChatModelId(props.modelId);

    // テーブル名は基盤スタックが環境変数に渡す名前(resourceName(stage, 'chat'))と同じ。
    this.table = new dynamodb.Table(this, 'Table', {
      tableName: resourceName(stage, 'chat'),
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: removalPolicy(stage),
    });

    // 基盤ロールを ARN で取り込み、ポリシーを本スタック側に置く(依存は Chat -> Foundation のみ)。
    const webRole = iam.Role.fromRoleArn(this, 'WebRole', props.webRole.roleArn, {
      mutable: true,
    });
    const profileArn = `arn:${this.partition}:bedrock:${this.region}:${this.account}:inference-profile/${this.modelId}`;
    const baseModelId = foundationModelId(this.modelId);
    this.webPolicy = new iam.Policy(this, 'WebChatAccess', {
      roles: [webRole],
      statements: [
        // カウンターの消費は項目ごとの UpdateItem だけ(読み取り・削除・追加は許可しない)。
        new iam.PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [this.table.tableArn],
        }),
        // 日本の推論プロファイル自体の呼び出し。
        new iam.PolicyStatement({
          actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
          resources: [profileArn],
        }),
        // プロファイルが振り分ける東京・大阪の同一モデル。そのプロファイル経由の呼び出しに限る。
        new iam.PolicyStatement({
          actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
          resources: CHAT_MODEL_REGIONS.map(
            (region) => `arn:${this.partition}:bedrock:${region}::foundation-model/${baseModelId}`,
          ),
          conditions: { ArnLike: { 'bedrock:InferenceProfileArn': profileArn } },
        }),
      ],
    });
  }
}
