import { getLocale } from '@/i18n/t';
import { deviceTimezone } from '@/device/timezone';

/** Clock time „14:05” of an instant in an IANA zone (the zone it happened in, else the phone's). */
export function clockTime(iso: string, timeZone: string | null): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone ?? deviceTimezone() }).format(new Date(iso));
}

/** Day and clock time „27 Nov, 14:00” of an instant in the zone it is meant in (a stop's appointment), else the phone's. */
export function dayAndTime(iso: string, timeZone: string | null): string {
  const day = new Intl.DateTimeFormat(getLocale() === 'sr' ? 'sr-Latn-RS' : 'en-GB', { day: 'numeric', month: 'short', timeZone: timeZone ?? deviceTimezone() }).format(new Date(iso));
  return `${day}, ${clockTime(iso, timeZone)}`;
}

/** A calendar date „1 Jun” from a server date `2026-06-01` (no time, so no zone shifts it). */
export function calendarDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(getLocale() === 'sr' ? 'sr-Latn-RS' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}
