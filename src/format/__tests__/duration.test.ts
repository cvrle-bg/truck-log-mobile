import { durationLabel } from '@/format/duration';
import { setLocale } from '@/i18n/t';

beforeEach(() => setLocale('en'));

describe('durationLabel', () => {
  it('formats minutes, whole hours and both', () => {
    expect(durationLabel(45)).toBe('45 min');
    expect(durationLabel(60)).toBe('1 h');
    expect(durationLabel(130)).toBe('2 h 10 min');
  });

  it('keeps hours past a day', () => {
    expect(durationLabel(25 * 60)).toBe('25 h');
  });

  it('uses the same units in sr', () => {
    setLocale('sr');
    expect(durationLabel(130)).toBe('2 h 10 min');
  });
});
