export const PASSWORD_MIN_LENGTH = 10;

export const PASSWORD_RULES_TEXT = `${PASSWORD_MIN_LENGTH}文字以上で、英大文字・英小文字・数字をそれぞれ1文字以上含めてください。`;

export function checkPasswordPolicy(password: string): boolean {
  return (
    [...password].length >= PASSWORD_MIN_LENGTH &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password)
  );
}
