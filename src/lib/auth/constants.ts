/**
 * Minimum password length enforced client-side on signup and password
 * change. Supabase's own "Minimum password length" auth setting is
 * left at its default rather than relied on — this constant is the
 * single source of truth so both screens can never drift apart again.
 */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Password strength rule shared by signup and password change: at
 * least MIN_PASSWORD_LENGTH characters, with at least one letter, one
 * digit, and one special character. Deliberately not requiring mixed
 * case — that bar catches the common weak patterns (purely numeric,
 * dictionary words) without frustrating end users with full
 * corporate-grade complexity rules.
 */
export function isPasswordStrongEnough(password: string): boolean {
  if (password.length < MIN_PASSWORD_LENGTH) return false;
  return (
    /[a-zA-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^a-zA-Z0-9]/.test(password)
  );
}
