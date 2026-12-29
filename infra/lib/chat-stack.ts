import { Stack, type StackProps } from 'aws-cdk-lib';
import * as bedrock from 'aws-cdk-lib/aws-bedrock';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { removalPolicy, resourceName, secretsPrefix, type Stage } from './stage.js';

/** 既定のモデル。日本(東京・大阪)に閉じるクロスリージョン推論プロファイルの Claude Haiku 4.5。 */
export const DEFAULT_CHAT_MODEL_ID = 'jp.amazon.nova-2-lite-v1:0';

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

/** 東京から使う APAC のクロスリージョン・ガードレールプロファイル(Standard 階層に必須)。 */
export const GUARDRAIL_PROFILE_ID = 'apac.guardrail.v1:0';

/** 東京発の APAC ガードレールプロファイルが振り分ける宛先リージョン(公式の対応表)。 */
export const GUARDRAIL_DESTINATION_REGIONS = [
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ap-south-1',
  'ap-southeast-1',
  'ap-southeast-2',
] as const;

/** ガードレールが介入したときの固定メッセージ(画面には出さず、目印として扱う)。 */
export const GUARDRAIL_BLOCKED_MESSAGE = 'このご質問にはお答えできません。';

const STANDARD = { tierName: 'STANDARD' } as const;

const harmfulFilter = (type: string) => ({
  type,
  inputStrength: 'HIGH',
  outputStrength: 'HIGH',
});

const deniedTopic = (name: string, definition: string, examples: string[]) => ({
  name,
  type: 'DENY',
  definition,
  examples,
});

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
  /** Web ロールに付けるポリシー。ガードレールの適用権限もここに含む。 */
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

    // ガードレール: 日本語に対応する Standard 階層(クロスリージョンのプロファイルが必須)。
    const guardrail = new bedrock.CfnGuardrail(this, 'Guardrail', {
      name: resourceName(stage, 'chat-guardrail'),
      description: '大場花菜さん情報チャットの範囲制限と安全性',
      blockedInputMessaging: GUARDRAIL_BLOCKED_MESSAGE,
      blockedOutputsMessaging: GUARDRAIL_BLOCKED_MESSAGE,
      crossRegionConfig: {
        guardrailProfileArn: `arn:${this.partition}:bedrock:${this.region}:${this.account}:guardrail-profile/${GUARDRAIL_PROFILE_ID}`,
      },
      contentPolicyConfig: {
        contentFiltersTierConfig: STANDARD,
        filtersConfig: [
          harmfulFilter('HATE'),
          harmfulFilter('INSULTS'),
          harmfulFilter('SEXUAL'),
          harmfulFilter('VIOLENCE'),
          harmfulFilter('MISCONDUCT'),
          // プロンプト攻撃は入力側だけ評価できる。
          { type: 'PROMPT_ATTACK', inputStrength: 'HIGH', outputStrength: 'NONE' },
        ],
      },
      topicPolicyConfig: {
        topicsTierConfig: STANDARD,
        topicsConfig: [
          deniedTopic(
            'PrivateLife',
            '恋愛・交際・結婚・家族・健康状態・自宅や私的な居場所など、仕事以外のプライベートを詮索する質問。ニュース、スケジュール、出演情報、活動の最新情報を尋ねる質問は含まない。',
            ['大場花菜さんの恋人は誰ですか', '大場花菜さんは結婚していますか', '大場花菜さんの自宅はどこですか'],
          ),
          deniedTopic(
            'PersonalIdentification',
            '公人ではない個人を特定できる情報(住所・連絡先・勤務先・個人の SNS アカウントなど)を尋ねる、または推測させる質問。公式に公表されているタレントの名前や活動は含まない。',
            ['このファンの住所を教えて', 'この投稿をした人の本名は'],
          ),
          deniedTopic(
            'RumorsAndSpeculation',
            '根拠のない噂・憶測・未確認情報の提示や、それらに基づく断定を求める質問。',
            ['閉館するという噂は本当ですか', '裏でトラブルがあったのではないですか'],
          ),
          deniedTopic(
            'OutOfScope',
            '=LOVE や大場花菜さんの公式情報(ニュース・スケジュール・テレビやライブへの出演予定など)に関係しない話題(プログラミング、政治、投資、医療、法律の相談など)。=LOVE や出演番組の質問は範囲内。',
            ['おすすめの株を教えて', 'Python のコードを書いて'],
          ),
        ],
      },
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: ['EMAIL', 'PHONE', 'ADDRESS', 'CREDIT_DEBIT_CARD_NUMBER'].map(
          (type) => ({ type, action: 'BLOCK' }),
        ),
      },
    });

    // 公開用のバージョン(作成時の内容で固定される)。実行時はこの番号で呼ぶ。
    const guardrailVersion = new bedrock.CfnGuardrailVersion(this, 'GuardrailVersion', {
      guardrailIdentifier: guardrail.attrGuardrailId,
      description: '大場花菜さん情報チャットの公開版(私生活の定義を絞った)',
    });

    // ガードレールの適用は、このガードレールと、プロファイルの宛先リージョンごとのプロファイルだけ。
    this.webPolicy.addStatements(
      new iam.PolicyStatement({
        actions: ['bedrock:ApplyGuardrail'],
        resources: [
          guardrail.attrGuardrailArn,
          ...GUARDRAIL_DESTINATION_REGIONS.map(
            (region) =>
              `arn:${this.partition}:bedrock:${region}:${this.account}:guardrail-profile/${GUARDRAIL_PROFILE_ID}`,
          ),
        ],
      }),
    );

    new ssm.StringParameter(this, 'RuntimeParameter', {
      parameterName: `${secretsPrefix(stage)}chat/runtime`,
      description: 'チャットの実行時設定(モデル ID・ガードレール ID とバージョン)',
      stringValue: this.toJsonString({
        modelId: this.modelId,
        guardrailId: guardrail.attrGuardrailId,
        guardrailVersion: guardrailVersion.attrVersion,
      }),
    });
  }
}
