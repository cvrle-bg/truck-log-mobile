import { getLocales } from 'expo-localization';

import type { Locale } from '@/i18n/t';

/** `sr` when the phone's first language is Serbian, otherwise `en`. */
export function deviceLocale(): Locale {
  return getLocales()[0]?.languageCode === 'sr' ? 'sr' : 'en';
}
