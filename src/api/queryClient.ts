import { focusManager, MutationCache, QueryCache, QueryClient, type DefaultOptions } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { isLogged, log } from '@/log/logger';

import { ApiError } from './errors';
import { isSessionEnded, signOutLocally } from './session';

const MAX_RETRIES = 2;

/** Retries only a dropped connection; a domain error (`trip.not_planned`, …) will not change on retry. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_RETRIES && (!(error instanceof ApiError) || error.code === 'network');
}

/**
 * The app's query client. Any query or action the server answers with „session ended” signs the driver out on
 * this phone (login screen, empty cache, no pause reminder) instead of leaving the last driver's trip on screen.
 * `overrides` replace default options (tests turn retries and caching off).
 */
export function createQueryClient(overrides: DefaultOptions = {}): QueryClient {
  const logFailure = (error: unknown, area: string): void => {
    if (!isLogged(error)) {
      log.error({ source: 'ui', area, message: 'background request failed', cause: error });
    }
  };
  const onError = (error: unknown): void => {
    if (isSessionEnded(error)) {
      void signOutLocally(client);
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        logFailure(error, `${String(query.queryKey[0])}.load`);
        onError(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        const area: unknown = mutation.meta?.area;
        logFailure(error, typeof area === 'string' ? area : 'mutation');
        onError(error);
      },
    }),
    defaultOptions: {
      queries: { staleTime: 30_000, retry: shouldRetry, ...overrides.queries },
      mutations: { retry: false, ...overrides.mutations },
    },
  });
  return client;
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
