import { ApiError, errorText } from '@/api/errors';
import type { T } from '@/i18n/t';

import { dayLabel } from './rules';

/** What the stays form shows for a refusal: the text, whether the list must be read again, and where the text goes. */
export interface StayErrorText {
  text: string;
  /** The stay changed or went away meanwhile: read the list again and leave the change. */
  reload: boolean;
  /** The text belongs under the exit (a later stay needs this one to end). */
  underExit: boolean;
}

/**
 * The text of an error from adding, changing or removing a stay. The border button shares these codes but keeps the
 * texts of `errorText`; only this form words them for stays. Every error is still logged once, through `errorText`.
 */
export function stayErrorText(e: unknown, t: T): StayErrorText {
  const usual = errorText(e, t, 'stay.ui');
  const plain = (text: string, more: Partial<StayErrorText> = {}): StayErrorText => ({ text, reload: false, underExit: false, ...more });
  if (!(e instanceof ApiError)) {
    return plain(usual);
  }
  switch (e.code) {
    case 'crossing.in_future':
      return plain(t('The date cannot be in the future.'));
    case 'crossing.stay_overlaps': {
      const { entered, exited } = e.params;
      if (exited) {
        return plain(t('This overlaps the stay :entered – :exited.', { entered: entered ? dayLabel(entered) : '—', exited: dayLabel(exited) }));
      }
      // An empty exit with an entry is the open stay; without the stay's days there is nothing to name.
      return entered
        ? plain(t('You are still in the EU since :entered. Add the exit of that stay first.', { entered: dayLabel(entered) }))
        : plain(t('This overlaps another stay.'));
    }
    case 'crossing.after_also_entry':
      return plain(t('A later stay exists, so this one needs an exit.'), { underExit: true });
    case 'crossing.undo_expired':
      return plain(t('This stay can no longer be changed. Ask your carrier to correct it.'));
    // The list is read again by itself (the modal has no pull to refresh), so a stay gone reads as one changed.
    case 'crossing.not_allowed':
    case 'not_found':
      return plain(t('This stay changed in the meantime.'), { reload: true });
    default:
      return plain(usual);
  }
}
