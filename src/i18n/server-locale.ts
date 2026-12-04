import { cookies } from 'next/headers';

import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, type Locale } from './config';

/**
 * Resolve the current request's locale outside a React tree — Route
 * Handlers (`src/app/api/**\/route.ts`) have no next-intl context, but
 * `cookies()` is available exactly like in a Server Component/Action.
 * Mirrors the fallback chain in `request.ts` (the next-intl provider's
 * own resolver) so both paths agree on the same locale for the same
 * request. Server-only — never import this from a client component
 * (unlike `./config`, which the language picker does use client-side).
 */
export async function getServerLocale(): Promise<Locale> {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookieLocale)) return cookieLocale;
  if (isLocale(process.env.NEXT_PUBLIC_APP_LOCALE)) {
    return process.env.NEXT_PUBLIC_APP_LOCALE as Locale;
  }
  return DEFAULT_LOCALE;
}
