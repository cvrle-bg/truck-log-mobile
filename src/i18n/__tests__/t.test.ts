import { ApiError, ERROR_KEYS, errorText, type ErrorCode } from '@/api/errors';
import { act, renderHook } from '@testing-library/react-native';

import { getLocale, setLocale, t, translatorFor } from '@/i18n/t';
import { useT } from '@/i18n/useT';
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

  it('a value put in is never replaced again (a server text holding „:route” stays as it is)', () => {
    expect(t('Mark :reference (:route) as completed?', { reference: '6046059 :route', route: 'Beograd → München' }))
      .toBe('Mark 6046059 :route (Beograd → München) as completed?');
    expect(t(':a :a', { a: '$& $1' })).toBe('$& $1 $& $1');
  });

  it('never reads Object.prototype as a translation, and gives empty text for a missing key', () => {
    setLocale('sr');
    expect(t('constructor')).toBe('constructor');
    expect(t('__proto__', { x: 1 })).toBe('__proto__');
    expect(t(undefined as unknown as string, { plate: 'X' })).toBe('');
  });

  it('knows its language: the module t follows the current one, a bound translator keeps its own', () => {
    expect(t.locale).toBe('en');
    setLocale('sr');
    expect(t.locale).toBe('sr');
    expect(translatorFor('en')('Trip')).toBe('Trip');
    expect(translatorFor('sr')('Trip')).toBe('Tura');
    expect(translatorFor('sr')).toBe(translatorFor('sr'));
  });
});

describe('useT', () => {
  it('hands out a different translator after a language switch, so memoized texts are recomputed', async () => {
    const { result } = await renderHook(() => useT());
    const english = result.current;
    expect(english('Trip')).toBe('Trip');

    await act(async () => setLocale('sr'));

    expect(result.current).not.toBe(english);
    expect(result.current.locale).toBe('sr');
    expect(result.current('Trip')).toBe('Tura');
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

  it('shows the generic text for a code a newer server sends, with or without params, and never crashes', () => {
    const newer = (code: string, params: Record<string, string> = {}) => new ApiError(code as ErrorCode, params);
    expect(errorText(newer('trip.vehicle_inspection_due', { date: '2026-12-01' }), t)).toBe('Something went wrong. Try again.');
    expect(errorText(newer('trip.vehicle_inspection_due'), t)).toBe('Something went wrong. Try again.');
    for (const code of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(errorText(newer(code, { x: '1' }), t)).toBe('Something went wrong. Try again.');
    }
    setLocale('sr');
    expect(errorText(newer('trip.vehicle_inspection_due', { date: 'x' }), t)).toBe('Nešto je pošlo naopako. Pokušajte ponovo.');
  });
});
