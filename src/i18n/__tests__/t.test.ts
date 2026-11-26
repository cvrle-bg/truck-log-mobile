import { ApiError, ERROR_KEYS, errorText, type ErrorCode } from '@/api/errors';
import { getLocale, setLocale, t } from '@/i18n/t';
import sr from '@/i18n/sr.json';

beforeEach(() => setLocale('en'));

describe('t', () => {
  it('replaces placeholders', () => {
    expect(t('Status updated to :name', { name: 'Utovar' })).toBe('Status updated to Utovar');
  });

  it('translates in sr and returns the key when unknown', () => {
    setLocale('sr');
    expect(getLocale()).toBe('sr');
    expect(t('Trip accepted.')).toBe('Tura prihvaćena.');
    expect(t('No such key')).toBe('No such key');
  });

  it('replaces the longest placeholder name first', () => {
    expect(t(':minutes and :min', { min: 'A', minutes: 'B' })).toBe('B and A');
  });
});

describe('errorText', () => {
  const codes = Object.keys(ERROR_KEYS) as ErrorCode[];

  it.each(['en', 'sr'] as const)('resolves every code to a non-empty string in %s', (locale) => {
    setLocale(locale);
    for (const code of codes) {
      const text = errorText(new ApiError(code, { plate: 'X' }), t);
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/:plate/);
      if (locale === 'sr') {
        expect(sr).toHaveProperty([ERROR_KEYS[code]]);
      }
    }
  });

  it('puts params into the text', () => {
    expect(errorText(new ApiError('trip.not_behind_truck', { plate: 'BG 9876-CD' }), t)).toContain('BG 9876-CD');
  });

  it('falls back to unknown for other errors', () => {
    expect(errorText(new Error('x'), t)).toBe('Something went wrong. Try again.');
  });
});
