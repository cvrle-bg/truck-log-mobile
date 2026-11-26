import type { Locale } from '@/i18n/t';

/** A number grouped the way the app language does it: 18.400 (sr) / 18,400 (en). */
export function numberLabel(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'sr' ? 'sr-Latn-RS' : 'en-GB', { maximumFractionDigits: 2 }).format(value);
}
