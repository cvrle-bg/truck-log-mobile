import { getCalendars } from 'expo-localization';

const FALLBACK_TIMEZONE = 'Europe/Belgrade';

/** The device's IANA time zone, or Europe/Belgrade when the system does not report one. */
export function deviceTimezone(): string {
  return getCalendars()[0]?.timeZone ?? FALLBACK_TIMEZONE;
}
