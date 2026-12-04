import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH, isPasswordStrongEnough } from './constants';

describe('isPasswordStrongEnough', () => {
  it('rejects passwords shorter than the minimum', () => {
    expect(isPasswordStrongEnough('a1!'.repeat(2))).toBe(false); // 6 chars
  });

  it('rejects purely numeric passwords', () => {
    expect(isPasswordStrongEnough('12345678')).toBe(false);
  });

  it('rejects purely alphabetic passwords', () => {
    expect(isPasswordStrongEnough('abcdefgh')).toBe(false);
  });

  it('rejects a password missing a special character', () => {
    expect(isPasswordStrongEnough('abcdefg1')).toBe(false);
  });

  it('accepts a password with a letter, a digit, and a special character at the minimum length', () => {
    expect(
      isPasswordStrongEnough('a'.repeat(MIN_PASSWORD_LENGTH - 2) + '1!')
    ).toBe(true);
  });

  it('accepts a typical strong password', () => {
    expect(isPasswordStrongEnough('Sn4ck-Time!')).toBe(true);
  });
});
