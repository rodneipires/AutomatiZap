/**
 * Where to send the user after an auth link (password reset, email
 * confirmation). Only same-site paths are allowed: a crafted link like
 * /auth/callback?next=https://evil.example would otherwise turn our
 * domain into an open redirect for phishing.
 */
export function safeNextPath(
  next: string | null | undefined,
  fallback = '/dashboard'
): string {
  if (!next) return fallback;
  // Must be a path on this site: "/x", never "//host" or "/\host"
  // (browsers treat both as protocol-relative URLs to another host).
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return fallback;
  // No control characters (header splitting, odd parser behaviour).
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
