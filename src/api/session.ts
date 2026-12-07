import type { QueryClient } from '@tanstack/react-query';

import { cancelPauseReminder } from '@/device/notifications';
import { stopTracking } from '@/features/tracking/controller';

import { ApiError } from './errors';

const ME_KEY = 'me';

/**
 * Forgets the driver on this phone: every cached server answer goes, `me` becomes empty (the root layout then
 * shows login), the pause reminder is cancelled and background tracking stops (its saved points cleared). Used by
 * Log out and when the server ends the session.
 */
export function signOutLocally(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY });
  queryClient.setQueryData([ME_KEY], null);
  void cancelPauseReminder();
  void stopTracking();
}

/** The server no longer accepts the stored token (revoked, expired, driver removed). */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'auth.expired';
}
