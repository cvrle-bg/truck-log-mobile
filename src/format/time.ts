import { deviceTimezone } from '@/device/timezone';

/** Clock time „14:05” of an instant in an IANA zone (the zone it happened in, else the phone's). */
export function clockTime(iso: string, timeZone: string | null): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone ?? deviceTimezone() }).format(new Date(iso));
}
