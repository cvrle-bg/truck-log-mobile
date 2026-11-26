import { durationLabel } from '@/format/duration';
import { translatorFor } from '@/i18n/t';

const en = translatorFor('en');

describe('durationLabel', () => {
  it('formats minutes, whole hours and both', () => {
    expect(durationLabel(45, en)).toBe('45 min');
    expect(durationLabel(60, en)).toBe('1 h');
    expect(durationLabel(130, en)).toBe('2 h 10 min');
  });

  it('keeps hours past a day', () => {
    expect(durationLabel(25 * 60, en)).toBe('25 h');
  });

  it('uses the same units in sr', () => {
    expect(durationLabel(130, translatorFor('sr'))).toBe('2 h 10 min');
  });
});
