import { ApiError, errorText } from '@/api/errors';
import { translatorFor } from '@/i18n/t';

import { stayErrorText } from '../stayErrors';

const en = translatorFor('en');
const sr = translatorFor('sr');

describe('stayErrorText', () => {
  it.each([
    [new ApiError('crossing.in_future'), 'The date cannot be in the future.', 'Datum ne može biti u budućnosti.'],
    [new ApiError('crossing.exit_before_entry'), 'The exit has to come after the entry.', 'Izlazak mora biti posle ulaska.'],
    [
      new ApiError('crossing.stay_overlaps', { entered: '2026-10-12', exited: '2026-10-18' }),
      'This overlaps the stay 12.10.2026 – 18.10.2026.', 'Preklapa se sa boravkom 12.10.2026 – 18.10.2026.',
    ],
    [
      new ApiError('crossing.stay_overlaps', { entered: '2026-11-02', exited: '' }),
      'You are still in the EU since 02.11.2026. Add the exit of that stay first.', 'U EU ste od 02.11.2026. Prvo upišite izlazak tog boravka.',
    ],
    [
      new ApiError('crossing.undo_expired'),
      'This stay can no longer be changed. Ask your carrier to correct it.', 'Ovaj boravak više ne možete da menjate. Zamolite prevoznika da ga ispravi.',
    ],
  ])('%s has its own text, no reload', (error, english, serbian) => {
    expect(stayErrorText(error, en)).toEqual({ text: english, reload: false, underExit: false });
    expect(stayErrorText(error, sr).text).toBe(serbian);
  });

  it('a later stay: the text goes under the exit', () => {
    const error = new ApiError('crossing.after_also_entry');
    expect(stayErrorText(error, en)).toEqual({ text: 'A later stay exists, so this one needs an exit.', reload: false, underExit: true });
    expect(stayErrorText(error, sr).text).toBe('Postoji kasniji boravak, pa ovaj mora imati izlazak.');
  });

  it('a stay changed meanwhile reloads the list', () => {
    const error = new ApiError('crossing.not_allowed');
    expect(stayErrorText(error, en)).toEqual({ text: 'This stay changed in the meantime.', reload: true, underExit: false });
    expect(stayErrorText(error, sr).text).toBe('Boravak se u međuvremenu promenio.');
  });

  it('a stay gone (404) reloads the list and says the stay changed (the modal has no pull to refresh)', () => {
    const error = new ApiError('not_found');
    expect(stayErrorText(error, en)).toEqual({ text: 'This stay changed in the meantime.', reload: true, underExit: false });
    expect(stayErrorText(error, sr).text).toBe('Boravak se u međuvremenu promenio.');
  });

  it.each([
    [new ApiError('crossing.stay_overlaps')],
    [new ApiError('crossing.stay_overlaps', { exited: '' })],
  ])('an overlap without the stay it overlaps (%s) gets a plain text, not "still in the EU since —"', (error) => {
    expect(stayErrorText(error, en).text).toBe('This overlaps another stay.');
    expect(stayErrorText(error, sr).text).toBe('Preklapa se sa drugim boravkom.');
  });

  it('anything else is the usual text', () => {
    const error = new ApiError('network');
    expect(stayErrorText(error, en)).toEqual({ text: 'No connection. Try again.', reload: false, underExit: false });
    expect(stayErrorText(new Error('boom'), en).text).toBe('Something went wrong. Try again.');
  });

  it('the border button keeps its own texts for the same codes', () => {
    expect(errorText(new ApiError('crossing.in_future'), en)).toBe('The time cannot be in the future.');
    expect(errorText(new ApiError('crossing.undo_expired'), en)).toBe('This crossing can no longer be undone. Ask your carrier to correct it.');
  });
});
