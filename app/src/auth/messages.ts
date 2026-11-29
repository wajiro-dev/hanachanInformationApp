import { PASSWORD_RULES_TEXT } from './password-policy.js';
import type { AuthErrorKind } from './types.js';

const MESSAGES: Readonly<Record<AuthErrorKind, string>> = {
  invalid_input: '入力内容を確認してください。',
  invalid_password: `パスワードが規則を満たしていません。${PASSWORD_RULES_TEXT}`,
  invalid_credentials: 'メールアドレスまたはパスワードが正しくありません。',
  unconfirmed:
    'メールアドレスの確認が完了していません。新規登録の画面から、同じメールアドレスでもう一度登録し、確認コードを入力してください。',
  locked_out:
    'ログインに連続して失敗したため、しばらくログインできません。時間をおいてやり直してください。',
  code_invalid: 'コードが正しくありません。もう一度確認してください。',
  code_expired: 'コードの有効期限が切れています。コードを再送または再依頼してください。',
  delivery_failed: 'メールを送信できませんでした。時間をおいて、再送してください。',
  rate_limited: 'リクエストが多すぎます。しばらく待ってからやり直してください。',
  google_denied: 'Google でのログインができませんでした。',
  google_email_unverified:
    'Google アカウントのメールアドレスが確認できなかったため、ログインできません。',
  unavailable: 'ただいま利用できません。しばらくしてからやり直してください。',
};

const STATUS: Readonly<Record<AuthErrorKind, 400 | 401 | 403 | 429 | 502 | 503>> = {
  invalid_input: 400,
  invalid_password: 400,
  invalid_credentials: 401,
  unconfirmed: 403,
  locked_out: 429,
  code_invalid: 400,
  code_expired: 400,
  delivery_failed: 502,
  rate_limited: 429,
  google_denied: 400,
  google_email_unverified: 400,
  unavailable: 503,
};

export function isAuthErrorKind(value: unknown): value is AuthErrorKind {
  return typeof value === 'string' && Object.hasOwn(MESSAGES, value);
}

export function messageFor(kind: AuthErrorKind): string {
  return MESSAGES[kind];
}

export function statusFor(kind: AuthErrorKind): 400 | 401 | 403 | 429 | 502 | 503 {
  return STATUS[kind];
}

export const CONFIRMED_NOTICE = 'メールアドレスの確認が完了しました。ログインしてください。';
export const RESET_NOTICE = 'パスワードを変更しました。新しいパスワードでログインしてください。';
