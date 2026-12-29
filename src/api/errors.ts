import type { T } from '@/i18n/t';
import { log } from '@/log/logger';

/** Every code the server sends (45), sorted. A code outside this list is `unknown` to the app. */
export const SERVER_ERROR_CODES = [
  'auth.email_unverified', 'auth.expired', 'auth.invalid', 'auth.not_driver', 'auth.throttled',
  'auth.two_factor_invalid', 'auth.two_factor_required', 'auth.two_factor_setup_required',
  'crossing.after_also_entry', 'crossing.after_also_exit', 'crossing.before_also_entry', 'crossing.before_also_exit',
  'crossing.direction_not_offered', 'crossing.exit_before_entry', 'crossing.in_future', 'crossing.not_allowed',
  'crossing.stay_overlaps', 'crossing.undo_expired', 'forbidden', 'not_found',
  'pause.no_movement_alerts', 'pause.none_running', 'pause.not_allowed', 'pause.still_running', 'pause.unknown_kind',
  'request.invalid', 'request.leave_company_first', 'request.unavailable', 'server.error',
  'trip.all_statuses_done', 'trip.already_active', 'trip.already_answered', 'trip.cmr_required', 'trip.not_accepted',
  'trip.not_active', 'trip.not_behind_truck', 'trip.not_planned', 'trip.pause_running', 'trip.status_already_reached',
  'trip.status_no_movement_alerts', 'trip.status_not_current', 'trip.statuses_pending', 'trip.truck_busy', 'validation.invalid', 'validation.reason_length',
] as const;

export type ErrorCode = (typeof SERVER_ERROR_CODES)[number] | 'access.denied' | 'network' | 'unknown';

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
  'trip.status_not_current': 'This status is no longer the current one.',
  'trip.status_no_movement_alerts': 'This status does not watch for movement.',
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
  'auth.email_unverified': 'Verify your email address on the web first.',
  'auth.not_driver': 'This app is for drivers.',
  'auth.throttled': 'Too many attempts. Try again in :seconds s.',
  'auth.two_factor_invalid': 'The code is not valid.',
  'auth.two_factor_required': 'Enter the code from your authenticator app.',
  'auth.two_factor_setup_required': 'Turn on two-factor sign-in on the web to continue.',
  'crossing.direction_not_offered': 'This kind of crossing cannot be added here.',
  'crossing.not_allowed': 'This crossing cannot be recorded now.',
  forbidden: 'This action is not allowed.',
  not_found: 'This is no longer available. Pull down to refresh.',
  'pause.no_movement_alerts': 'This pause does not watch for movement.',
  'pause.still_running': 'The pause is still running. End it first.',
  'pause.unknown_kind': 'Unknown kind of pause. Pull down to refresh.',
  'request.invalid': 'The request is not valid. Update the app.',
  'server.error': 'Something went wrong on the server. Try again later.',
  'trip.already_answered': 'You have already answered this trip.',
  'trip.not_accepted': 'Accept the trip before starting it.',
  'validation.invalid': 'Check the entered data.',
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

/** Codes that are not a known domain outcome (a fault, not a refusal): logged as `error`, not `warn`. */
export const NON_DOMAIN_CODES: readonly string[] = ['unknown', 'network', 'access.denied', 'server.error', 'request.invalid'];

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
