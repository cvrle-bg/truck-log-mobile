import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useT } from '@/i18n/useT';
import { log } from '@/log/logger';
import { toast } from '@/ui/toast';

import type { Api } from './Api';
import { useApi } from './ApiContext';
import { errorText } from './errors';
import type { Ulid } from './types';

/** Every server read has one key; mutations invalidate by these. */
export const queryKeys = {
  me: ['me'],
  cabin: ['cabin'],
  planned: ['planned'],
  trip: (ulid: Ulid) => ['trip', ulid],
  /** Every cached trip (prefix of `trip(ulid)`). */
  trips: ['trip'],
  /**
   * The kinds with one trip's limits, under the cabin's key: every refetch or invalidation of the cabin reaches them too
   * (a kind's `alerts_on_movement` or limit can change on the server). The prefix `['cabin', 'pauseKinds']` reaches every trip's.
   */
  pauseKinds: (tripUlid: Ulid) => ['cabin', 'pauseKinds', tripUlid] as const,
  /** One trip's CMR file (bytes in memory only; see `useCmrFile`). */
  cmr: (tripUlid: Ulid) => ['cmr', tripUlid] as const,
  schengen: ['schengen'],
  company: ['company'],
  vehicles: ['vehicles'],
  requests: ['requests'],
  notifications: ['notifications'],
} as const;

export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.me, queryFn: () => api.me() });
}

/**
 * Refresh (pull down, a second tap on the open tab; decided 28.11.): the server may have changed anything the app shows —
 * the web, the dispatcher — so every query goes stale; the ones on screen refetch now, the rest when they are shown.
 * Resolves when the refetches settle; a failure stays with its query.
 */
export function useRefreshAll(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries(), [queryClient]);
}

export function useCabin() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.cabin, queryFn: () => api.cabin() });
}

export function usePlanned() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.planned, queryFn: () => api.plannedTrips() });
}

export function useTrip(ulid: Ulid) {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.trip(ulid), queryFn: () => api.trip(ulid), enabled: ulid !== '' });
}

/** Stale like the cabin (the app's default), so a return to the app refetches both. */
export function usePauseKinds(tripUlid: Ulid | null) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.pauseKinds(tripUlid ?? ''),
    queryFn: () => api.pauseKinds(tripUlid ?? ''),
    enabled: tripUlid !== null,
  });
}

/**
 * The CMR file: not kept (`gcTime: 0`) so the bytes leave memory when the screen closes and each open fetches it
 * fresh; never stale while the screen is open, so coming back to the app does not download it again. A failure is
 * retried by the user.
 */
export function useCmrFile(tripUlid: Ulid) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.cmr(tripUlid),
    queryFn: () => api.cmrFile(tripUlid),
    enabled: tripUlid !== '',
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

export function useSchengen() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.schengen, queryFn: () => api.schengen() });
}

export function useCompany() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.company, queryFn: () => api.company() });
}

export function useMyVehicles() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.vehicles, queryFn: () => api.myVehicles() });
}

export function useRequests() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.requests, queryFn: () => api.companyRequests() });
}

export function useNotifications() {
  const api = useApi();
  return useQuery({ queryKey: queryKeys.notifications, queryFn: () => api.notifications() });
}

export interface ApiMutationOptions<V, R> {
  /** Queries to refetch after the call — on success and on error alike, since an error usually means stale data. */
  invalidate: QueryKey[];
  /** Success toast: a UI key (translated with `t`), or a function returning already translated text. */
  success?: string | ((result: R, variables: V) => string);
  onSuccess?: (result: R, variables: V) => void;
  onError?: (error: unknown, variables: V) => void;
  /** `false` on screens that show the error inline (sheets, the crossings modal), so it is not shown twice. */
  toastError?: boolean;
  /** Calls with the same scope run one after another, in the order they were made (e.g. switch toggles). */
  scope?: string;
  /** Log area `<feature>.<action>` for a failure of this action; `mutation` when not given. */
  area?: string;
}

/**
 * A server action with the app's standard feedback: an error becomes a translated error toast, success shows
 * the `success` toast, and the `invalidate` queries refetch.
 *
 * `fn` gets the variables and the Api from context, so tests that inject a MockApi see the call:
 * `useApiMutation((ulid: Ulid, api) => api.acceptTrip(ulid), { invalidate: [queryKeys.planned], success: 'Trip accepted.' })`.
 */
export function useApiMutation<V = void, R = unknown>(fn: (variables: V, api: Api) => Promise<R>, options: ApiMutationOptions<V, R>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const t = useT();
  return useMutation({
    mutationFn: (variables: V) => fn(variables, api),
    scope: options.scope === undefined ? undefined : { id: options.scope },
    meta: { area: options.area },
    // Every server action the driver starts, and its success, is in the Release log (owner 11.12.); a failure is
    // logged where it happens (the request).
    onMutate: () => {
      log.info({ source: 'ui', area: options.area ?? 'mutation', message: 'driver action started' });
    },
    onSuccess: (result, variables) => {
      log.info({ source: 'ui', area: options.area ?? 'mutation', message: 'driver action done' });
      const { success } = options;
      if (success !== undefined) {
        toast(typeof success === 'string' ? t(success) : success(result, variables), 'success');
      }
      options.onSuccess?.(result, variables);
    },
    onError: (error, variables) => {
      if (options.toastError !== false) {
        toast(errorText(error, t, options.area ?? 'mutation'), 'error');
      }
      options.onError?.(error, variables);
    },
    onSettled: () => Promise.all(options.invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
