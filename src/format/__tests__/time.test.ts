import { numberLabel } from '../number';
import { calendarDay, clockTime, dayAndTime } from '../time';
import { setLocale } from '@/i18n/t';

describe('clockTime', () => {
  it('shows the clock time in the zone the event happened in', () => {
    expect(clockTime('2026-11-26T12:05:00Z', 'Europe/Belgrade')).toBe('13:05');
    expect(clockTime('2026-11-26T12:05:00Z', 'Europe/Sofia')).toBe('14:05');
  });

  it('uses the phone zone (Europe/Belgrade in tests) when the zone is unknown', () => {
    expect(clockTime('2026-11-26T12:05:00Z', null)).toBe('13:05');
  });
});

describe('dayAndTime', () => {
  it('shows the day and the clock time in the zone of the stop', () => {
    expect(dayAndTime('2026-11-27T13:00:00Z', 'Europe/Belgrade')).toBe('27 Nov, 14:00');
    expect(dayAndTime('2026-11-27T22:30:00Z', 'Europe/Sofia')).toBe('28 Nov, 00:30');
  });

  it('uses the phone zone when the stop has none, and the app language for the month', () => {
    expect(dayAndTime('2026-11-27T13:00:00Z', null)).toBe('27 Nov, 14:00');
    setLocale('sr');
    expect(dayAndTime('2026-11-27T13:00:00Z', 'Europe/Belgrade')).toMatch(/^27\. nov\w*,? 14:00$/);
  });
});

describe('numberLabel', () => {
  it('groups thousands the way the app language does', () => {
    expect(numberLabel(18400)).toBe('18,400');
    setLocale('sr');
    expect(numberLabel(18400)).toBe('18.400');
  });
});

describe('calendarDay', () => {
  it('formats a server date without shifting it by any zone', () => {
    expect(calendarDay('2026-06-01')).toBe('1 Jun');
    expect(calendarDay('2026-12-31')).toBe('31 Dec');
  });
});
