import type { QueryClient } from '@tanstack/react-query';

import { cancelPauseReminder } from '@/device/notifications';

import { ApiError } from './errors';

const ME_KEY = 'me';

/**
 * Forgets the driver on this phone: every cached server answer goes, `me` becomes empty (the root layout then
 * shows login) and the pause reminder is cancelled. Used by Log out and when the server ends the session.
 */
export function signOutLocally(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY });
  queryClient.setQueryData([ME_KEY], null);
  void cancelPauseReminder();
}

/** The server no longer accepts the stored token (revoked, expired, driver removed). */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'auth.expired';
}
