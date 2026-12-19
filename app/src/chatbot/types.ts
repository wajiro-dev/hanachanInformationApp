// チャット機能の共通定義(型と定数のみ。振る舞いは持たない)。

/** 履歴の往復数。クライアントも同じ値で切り詰める。 */
export const MAX_HISTORY_TURNS = 6;
/** 履歴1件あたりの最大文字数。超える分は先頭からこの文字数に切り詰める。 */
export const MAX_HISTORY_MESSAGE_CHARS = 1500;
/** 回答全体の期限(ミリ秒)。Lambda の 30 秒より短くする。 */
export const ANSWER_DEADLINE_MS = 25_000;

export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface ChatRequest {
  /** 空白のみは不可。上限は ChatLimits.maxQuestionChars。 */
  readonly question: string;
  /** 最大 MAX_HISTORY_TURNS * 2 件。user と assistant が交互。 */
  readonly history: readonly ChatMessage[];
}

export type RejectionKind =
  | 'invalid_input'
  | 'too_long'
  | 'forbidden'
  | 'user_limited'
  | 'global_limited'
  | 'disabled'
  | 'unavailable';

export interface ChatRejection {
  readonly ok: false;
  readonly error: {
    readonly kind: RejectionKind;
    readonly message: string;
    readonly retryAfterSeconds?: number;
  };
}

export type FailureKind = 'blocked' | 'timeout' | 'failed';

export interface ChatSource {
  readonly title: string;
  readonly url: string;
  readonly date: string;
}

/** 根拠情報の取得日時(ISO 8601)。 */
export interface DataAsOf {
  readonly news?: string;
  readonly schedule?: string;
}

export type ChatStreamEvent =
  | { readonly type: 'delta'; readonly text: string }
  | {
      readonly type: 'done';
      readonly sources: readonly ChatSource[];
      readonly dataAsOf: DataAsOf;
    }
  | { readonly type: 'error'; readonly kind: FailureKind; readonly message: string };

export type GroundingSourceKind = 'news' | 'schedule';

/**
 * 根拠の項目。タイトル・日付・カテゴリ・リンク先と、識別子・種別だけを持つ。
 * 本文・画像の属性は型に持たない(要件 2.2、2.3、7.2)。
 */
export interface GroundingItem {
  /** "N1" 形式 */
  readonly id: string;
  readonly source: GroundingSourceKind;
  readonly title: string;
  /** YYYY-MM-DD */
  readonly date: string;
  readonly category: string;
  readonly url: string;
}

export interface ChatLimits {
  readonly perUserPerHour: number;
  readonly perUserPerDay: number;
  readonly globalPerDay: number;
  readonly maxQuestionChars: number;
  readonly maxOutputTokens: number;
}

export const DEFAULT_CHAT_LIMITS: ChatLimits = Object.freeze({
  perUserPerHour: 20,
  perUserPerDay: 60,
  globalPerDay: 300,
  maxQuestionChars: 300,
  maxOutputTokens: 700,
});

/** 実行時パラメータ(SSM `chat/runtime`)。モデルとガードレールの ID。 */
export interface ChatRuntimeParams {
  readonly modelId: string;
  readonly guardrailId: string;
  readonly guardrailVersion: string;
}
