import { numberLabel } from '../number';
import { calendarDay, clockTime, dayAndTime, happenedAt } from '../time';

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
    expect(dayAndTime('2026-11-27T13:00:00Z', 'Europe/Belgrade', 'en')).toBe('27 Nov, 14:00');
    expect(dayAndTime('2026-11-27T22:30:00Z', 'Europe/Sofia', 'en')).toBe('28 Nov, 00:30');
  });

  it('uses the phone zone when the stop has none, and the given language for the month', () => {
    expect(dayAndTime('2026-11-27T13:00:00Z', null, 'en')).toBe('27 Nov, 14:00');
    expect(dayAndTime('2026-11-27T13:00:00Z', 'Europe/Belgrade', 'sr')).toMatch(/^27\. nov\w*,? 14:00$/);
  });

  it('adds the year when asked', () => {
    expect(dayAndTime('2025-11-27T13:00:00Z', 'Europe/Belgrade', 'en', true)).toBe('27 Nov 2025, 14:00');
  });
});

describe('happenedAt', () => {
  const now = new Date('2026-11-26T15:00:00Z');

  it('shows only the clock time for today, in the zone it happened in', () => {
    expect(happenedAt('2026-11-26T12:05:00Z', 'Europe/Belgrade', 'en', now)).toBe('13:05');
  });

  it('adds the day for an earlier day of this year', () => {
    expect(happenedAt('2026-11-25T12:05:00Z', 'Europe/Belgrade', 'en', now)).toBe('25 Nov, 13:05');
  });

  it('adds the year for an earlier year', () => {
    expect(happenedAt('2025-12-30T12:05:00Z', null, 'en', now)).toBe('30 Dec 2025, 13:05');
  });

  it('decides "today" in the zone of the event: 23:30 UTC is already tomorrow in Sofia', () => {
    expect(happenedAt('2026-11-26T23:30:00Z', 'Europe/Sofia', 'en', new Date('2026-11-26T23:40:00Z'))).toBe('01:30');
    expect(happenedAt('2026-11-26T21:30:00Z', 'Europe/Sofia', 'en', new Date('2026-11-26T23:40:00Z'))).toBe('26 Nov, 23:30');
  });
});

describe('numberLabel', () => {
  it('groups thousands the way the app language does', () => {
    expect(numberLabel(18400, 'en')).toBe('18,400');
    expect(numberLabel(18400, 'sr')).toBe('18.400');
  });
});

describe('calendarDay', () => {
  it('formats a server date without shifting it by any zone', () => {
    expect(calendarDay('2026-06-01', 'en')).toBe('1 Jun');
    expect(calendarDay('2026-12-31', 'en')).toBe('31 Dec');
  });
});
