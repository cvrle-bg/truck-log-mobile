import { numberLabel } from '../number';
import { clockTime } from '../time';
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

describe('numberLabel', () => {
  it('groups thousands the way the app language does', () => {
    expect(numberLabel(18400)).toBe('18,400');
    setLocale('sr');
    expect(numberLabel(18400)).toBe('18.400');
  });
});
