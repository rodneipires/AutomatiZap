import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { safeNextPath } from '@/lib/auth/safe-next';

const OTP_TYPES: EmailOtpType[] = [
  'recovery',
  'signup',
  'invite',
  'magiclink',
  'email_change',
  'email',
];

/**
 * Landing point of the links in Supabase auth emails (password reset,
 * email confirmation). Turns the link into a session cookie, then sends
 * the user on to `next` (same-site paths only).
 *
 * Handles both link styles Supabase uses:
 *   - ?code=...             PKCE (default for links requested from the app)
 *   - ?token_hash=...&type= when the email template builds the link itself
 *
 * An expired, reused or foreign link (e.g. opened in another browser,
 * where the PKCE verifier cookie doesn't exist) lands on a page that
 * explains it, instead of a bare error.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get('next'));
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') as EmailOtpType | null;

  const supabase = await createClient();
  let ok = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
    if (error)
      console.warn('[auth/callback] code exchange failed:', error.message);
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    ok = !error;
    if (error)
      console.warn('[auth/callback] token verification failed:', error.message);
  }

  if (ok) return NextResponse.redirect(new URL(next, url.origin));

  // Password-reset links fall back to "request a new link"; anything
  // else to the login page. Both read ?error=link_expired.
  const failure = next.startsWith('/reset-password')
    ? '/forgot-password'
    : '/login';
  return NextResponse.redirect(
    new URL(`${failure}?error=link_expired`, url.origin)
  );
}
