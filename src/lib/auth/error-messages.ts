import type { AuthError } from '@supabase/supabase-js';

/**
 * Supabase Auth returns English-only error messages (error.message) —
 * there's no locale param on signInWithPassword/signUp/etc. Screens
 * that surface auth errors should match on the stable `error.code`
 * (added in recent supabase-js versions) and translate via their own
 * `errorXxx` keys instead of showing `error.message` directly.
 *
 * Returns a translation-key suffix; the caller's own namespace must
 * define a matching `errorGeneric` plus whichever of the keys below
 * are reachable from that screen.
 */
export function authErrorKey(error: AuthError): string {
  switch (error.code) {
    case 'invalid_credentials':
      return 'errorInvalidCredentials';
    case 'email_not_confirmed':
      return 'errorEmailNotConfirmed';
    case 'user_banned':
      return 'errorUserBanned';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'errorRateLimited';
    case 'email_exists':
    case 'user_already_exists':
      return 'errorEmailExists';
    case 'weak_password':
      return 'errorWeakPassword';
    // updateUser({ password }) with the current password. Only reachable
    // from the reset-password screen.
    case 'same_password':
      return 'errorSamePassword';
    // Admin turned off "Allow new users to sign up" in Supabase Auth.
    // Only reachable from signUp.
    case 'signup_disabled':
      return 'errorSignupDisabled';
    default:
      return 'errorGeneric';
  }
}
