import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';

import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale } from './config';

export default getRequestConfig(async () => {
  // The user's language picker (Settings → Appearance) writes this cookie.
  // Fall back to the env var (pre-picker default) and then the hard default.
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(cookieLocale)
    ? cookieLocale
    : isLocale(process.env.NEXT_PUBLIC_APP_LOCALE)
      ? process.env.NEXT_PUBLIC_APP_LOCALE
      : DEFAULT_LOCALE;

  let messages;
  try {
    messages = (await import(`../../messages/${locale}.json`)).default;
  } catch (error) {
    // Fallback to English if the dictionary for the requested locale doesn't exist yet
    messages = (await import(`../../messages/en.json`)).default;
  }

  return {
    locale,
    messages
  };
});
