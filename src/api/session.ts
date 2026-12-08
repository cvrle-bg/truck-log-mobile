import type { QueryClient } from '@tanstack/react-query';

import { cancelPauseReminder } from '@/device/notifications';
import { stopTracking } from '@/features/tracking/controller';

import { ApiError } from './errors';

const ME_KEY = 'me';

/**
 * Forgets the driver on this phone: every cached server answer goes, `me` becomes empty (the root layout then
 * shows login), the pause reminder is cancelled and background tracking stops (its saved points cleared). Used by
 * Log out and when the server ends the session. Resolves when tracking has stopped; callers that need not wait ignore it.
 */
export function signOutLocally(queryClient: QueryClient): Promise<void> {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY });
  queryClient.setQueryData([ME_KEY], null);
  void cancelPauseReminder();
  return stopTracking();
}

/** The query client of the screens, while they are mounted in this JS context (none in a headless background run). */
let screensClient: QueryClient | null = null;

/** The root navigator registers its query client while mounted; returns the function that unregisters it. */
export function registerSessionClient(queryClient: QueryClient): () => void {
  screensClient = queryClient;
  return () => {
    if (screensClient === queryClient) screensClient = null;
  };
}

/**
 * The session ended outside the screens (a background task got „session ended”). With the screens running, the
 * driver is signed out there first, so they leave the logged-in tree before tracking is stopped and its store cleared
 * (a still-mounted tracking hook would otherwise start again). Tracking is stopped once: two stops at once would
 * both stop the same tasks. Never throws.
 */
export async function endSession(): Promise<void> {
  await (screensClient ? signOutLocally(screensClient) : stopTracking());
}

/** The server no longer accepts the stored token (revoked, expired, driver removed). */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'auth.expired';
}
