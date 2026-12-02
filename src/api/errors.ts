import type { T } from '@/i18n/t';
import { log } from '@/log/logger';

export type ErrorCode =
  | 'trip.not_planned' | 'trip.already_active' | 'trip.truck_busy' | 'trip.not_behind_truck'
  | 'trip.not_active' | 'trip.all_statuses_done' | 'trip.status_already_reached' | 'trip.cmr_required' | 'trip.pause_running' | 'trip.statuses_pending'
  | 'validation.reason_length' | 'pause.not_allowed' | 'pause.none_running'
  | 'crossing.in_future' | 'crossing.before_also_exit' | 'crossing.before_also_entry' | 'crossing.after_also_exit' | 'crossing.after_also_entry'
  | 'crossing.exit_before_entry' | 'crossing.stay_overlaps' | 'crossing.undo_expired'
  | 'request.unavailable' | 'request.leave_company_first'
  | 'auth.invalid' | 'auth.expired' | 'access.denied' | 'network' | 'unknown';

export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly params: Record<string, string> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export const ERROR_KEYS: Record<ErrorCode, string> = {
  'trip.not_planned': 'Trip is not planned anymore.',
  'trip.already_active': 'You already have an active trip.',
  'trip.truck_busy': 'This truck is on another trip right now.',
  'trip.not_behind_truck': 'This trip is on truck :plate, which you are not driving right now. Ask your carrier.',
  'trip.not_active': 'Trip is not active.',
  'trip.all_statuses_done': 'All statuses are already done.',
  'trip.status_already_reached': 'This status is already marked.',
  'trip.cmr_required': 'Attach the signed CMR.',
  'trip.pause_running': 'A pause is running. End it first.',
  'trip.statuses_pending': 'Mark all statuses first.',
  'validation.reason_length': 'The reason must be between 3 and 500 characters.',
  'pause.not_allowed': 'A pause is already running, or the trip is not on the road.',
  'pause.none_running': 'No pause is running.',
  'crossing.in_future': 'The time cannot be in the future.',
  'crossing.before_also_exit': 'The crossing before this one is also an exit.',
  'crossing.before_also_entry': 'The crossing before this one is also an entry.',
  'crossing.after_also_exit': 'The crossing after this one is also an exit.',
  'crossing.after_also_entry': 'The crossing after this one is also an entry.',
  'crossing.exit_before_entry': 'The exit has to come after the entry.',
  'crossing.stay_overlaps': 'The stay has to fall between an exit and the next entry, with no other crossing inside it.',
  'crossing.undo_expired': 'This crossing can no longer be undone. Ask your carrier to correct it.',
  'request.unavailable': 'This request is no longer available.',
  'request.leave_company_first': 'Leave your current company before accepting.',
  'auth.invalid': 'These credentials do not match our records.',
  'auth.expired': 'Your session has ended. Log in again.',
  'access.denied': 'This version of the app cannot reach the server. Update the app.',
  network: 'No connection. Try again.',
  unknown: 'Something went wrong. Try again.',
};

/** Whether this app version knows the code (a server can be newer than the app; own keys only, never `toString`). */
export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && Object.hasOwn(ERROR_KEYS, code);
}

/** The translated text of a code (pure: no logging). A code the app does not know is the generic „Something went wrong”. */
export function codeText(code: ErrorCode, params: Record<string, string>, t: T): string {
  return isErrorCode(code) ? t(ERROR_KEYS[code], params) : t(ERROR_KEYS.unknown);
}

/** Codes that are not a known domain outcome: logged as `error`, not `warn`. */
const NON_DOMAIN_CODES: readonly string[] = ['unknown', 'network', 'access.denied'];

/**
 * The translated text of an error, which also logs it (once per error object, however often a screen renders it).
 * An error the app does not know — including a code a newer server sends — is the generic „Something went wrong”:
 * the server's own `message` is never shown. `null` and other non-objects are „no error” and are not logged.
 */
export function errorText(e: unknown, t: T, area = 'ui.message'): string {
  if (typeof e === 'object' && e !== null) {
    const domain = e instanceof ApiError && isErrorCode(e.code) && !NON_DOMAIN_CODES.includes(e.code);
    const input = { source: 'ui', area, message: 'error shown to the driver', cause: e } as const;
    if (domain) log.warn(input);
    else log.error(input);
  }
  if (e instanceof ApiError) {
    return codeText(e.code, e.params, t);
  }
  return t(ERROR_KEYS.unknown);
}
