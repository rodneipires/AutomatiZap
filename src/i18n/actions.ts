'use server';

import { cookies } from 'next/headers';

import { LOCALE_COOKIE, isLocale, type Locale } from './config';

export async function setLocale(locale: Locale) {
  if (!isLocale(locale)) return;

  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  });
}
