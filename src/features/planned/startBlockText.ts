import { ApiError, errorText } from '@/api/errors';
import type { ApiErrorBody } from '@/api/types';
import type { T } from '@/i18n/t';

/**
 * Some start blocks read better as a hint on the trip than as the error text of a failed press (the web's
 * planned list says „You can start it once the current trip is completed.” where the error toast says „You
 * already have an active trip.”). Everything else is the error's own text.
 */
const START_BLOCK_HINTS: Partial<Record<ApiErrorBody['code'], string>> = {
  'trip.already_active': 'You can start it once the current trip is completed.',
};

/** Why the server does not let this trip start, as shown in place of the Start button. */
export function startBlockText(block: ApiErrorBody, t: T): string {
  const hint = Object.hasOwn(START_BLOCK_HINTS, block.code) ? START_BLOCK_HINTS[block.code] : undefined;
  return hint !== undefined ? t(hint, block.params) : errorText(new ApiError(block.code, block.params), t);
}
