import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULES_TEXT,
  checkPasswordPolicy,
} from '../../src/auth/password-policy.js';

describe('checkPasswordPolicy', () => {
  it('accepts a password that meets every rule', () => {
    expect(checkPasswordPolicy('Abcdefgh12')).toBe(true);
    expect(checkPasswordPolicy('Passw0rd!?long')).toBe(true);
  });

  it('rejects passwords shorter than the minimum length', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(10);
    expect(checkPasswordPolicy('Abcdefg12')).toBe(false);
    expect(checkPasswordPolicy('')).toBe(false);
  });

  it('accepts exactly the minimum length', () => {
    expect(checkPasswordPolicy('Abcdefghi1')).toBe(true);
  });

  it('rejects a missing uppercase letter', () => {
    expect(checkPasswordPolicy('abcdefgh12')).toBe(false);
  });

  it('rejects a missing lowercase letter', () => {
    expect(checkPasswordPolicy('ABCDEFGH12')).toBe(false);
  });

  it('rejects a missing digit', () => {
    expect(checkPasswordPolicy('Abcdefghij')).toBe(false);
  });

  it('does not require a symbol', () => {
    expect(checkPasswordPolicy('Abcdefgh12')).toBe(true);
  });

  it('describes the rules for display', () => {
    expect(PASSWORD_RULES_TEXT).toContain('10');
  });
});
