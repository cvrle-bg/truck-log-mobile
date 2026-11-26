import { deviceTimezone } from '@/device/timezone';
import type { Locale } from '@/i18n/t';

const intlLocale = (locale: Locale): string => (locale === 'sr' ? 'sr-Latn-RS' : 'en-GB');

/** Clock time „14:05” of an instant in an IANA zone (the zone it happened in, else the phone's). */
export function clockTime(iso: string, timeZone: string | null): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone ?? deviceTimezone() }).format(new Date(iso));
}

/**
 * Day and clock time „27 Nov, 14:00” of an instant in the zone it is meant in (a stop's appointment), else the
 * phone's; with the year („27 Nov 2025, 14:00”) when `withYear` is set.
 */
export function dayAndTime(iso: string, timeZone: string | null, locale: Locale, withYear = false): string {
  const day = new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: timeZone ?? deviceTimezone(),
  }).format(new Date(iso));
  return `${day}, ${clockTime(iso, timeZone)}`;
}

/** `2026-11-27` of an instant in a zone. */
function calendarDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at);
}

/**
 * When something happened (a status, a crossing), in the zone it happened in (else the phone's): „14:05” today,
 * „25 Nov, 14:05” earlier this year, „25 Nov 2025, 14:05” in an earlier year.
 */
export function happenedAt(iso: string, timeZone: string | null, locale: Locale, now: Date = new Date()): string {
  const zone = timeZone ?? deviceTimezone();
  const day = calendarDate(new Date(iso), zone);
  const today = calendarDate(now, zone);
  if (day === today) {
    return clockTime(iso, timeZone);
  }
  return dayAndTime(iso, timeZone, locale, day.slice(0, 4) !== today.slice(0, 4));
}

/** A calendar date „1 Jun” from a server date `2026-06-01` (no time, so no zone shifts it). */
export function calendarDay(date: string, locale: Locale): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}
