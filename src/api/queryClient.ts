import { focusManager, QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { ApiError } from './errors';

const MAX_RETRIES = 2;

/** Retries only a dropped connection; a domain error (`trip.not_planned`, …) will not change on retry. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_RETRIES && (!(error instanceof ApiError) || error.code === 'network');
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
}

/** The app's one QueryClient (tests make their own with `createTestQueryClient`). */
export const appQueryClient = createQueryClient();

/** Tells TanStack Query whether the app is in the foreground. */
export function onAppStateChange(status: AppStateStatus): void {
  focusManager.setFocused(status === 'active');
}

/**
 * Wires `focusManager` to `AppState`, so every query (tab badges, Schengen badge, cabin) refetches when
 * the driver comes back to the app. Mount once, in the root layout.
 */
export function useRefetchOnAppFocus(): void {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => subscription.remove();
  }, []);
}
